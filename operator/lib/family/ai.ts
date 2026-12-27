import { PDFParse } from 'pdf-parse';
import { callOpenAI, resolveOpenAIModel } from '@/lib/ai/openai';
import { buildFamilyAiContext } from './db';
import type {
  ExtractedBondDraft,
  FamilyDocument,
  FamilyHolder,
  FamilyInstrumentCategory,
  PolicyStatus,
  PremiumFrequency,
} from './types';

const VALID_HOLDERS = new Set<FamilyHolder>(['Mom', 'Dad', 'Joint']);
const VALID_CATEGORIES = new Set<FamilyInstrumentCategory>([
  'identity_kyc',
  'bank_account',
  'health_insurance',
  'life_insurance',
  'govt_bond',
  'post_office',
  'fd_rd',
  'pension_govt',
  'other',
]);
const VALID_FREQUENCIES = new Set<PremiumFrequency>([
  'monthly',
  'quarterly',
  'half_yearly',
  'yearly',
  'one_time',
  'none',
]);
const VALID_STATUSES = new Set<PolicyStatus>(['active', 'matured', 'paid_up', 'closed']);

export interface InputUploadFile {
  name: string;
  mimeType: string;
  bytes: Buffer;
}

export async function extractPdfText(bytes: Buffer): Promise<string> {
  const parser = new PDFParse({ data: bytes });
  try {
    const result = await parser.getText();
    return String(result.text ?? '').trim();
  } finally {
    await parser.destroy();
  }
}

export async function analyzeUploadedBondDocuments(input: {
  files: InputUploadFile[];
  uploadedDocuments: FamilyDocument[];
  hintHolder?: FamilyHolder;
  userNote?: string;
}): Promise<ExtractedBondDraft> {
  const textParts: string[] = [];
  const imageParts: Array<{ name: string; dataUrl: string }> = [];

  for (const f of input.files) {
    if (f.mimeType === 'application/pdf') {
      const pdfText = await extractPdfText(f.bytes).catch(() => '');
      if (pdfText) {
        textParts.push(`--- PDF: ${f.name} ---\n${pdfText.slice(0, 14_000)}`);
      } else {
        textParts.push(`--- PDF: ${f.name} (scanned/no selectable text) ---`);
      }
    } else if (f.mimeType.startsWith('image/')) {
      const base64 = f.bytes.toString('base64');
      imageParts.push({
        name: f.name,
        dataUrl: `data:${f.mimeType};base64,${base64}`,
      });
    }
  }

  const combinedText = textParts.join('\n\n').trim();
  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    return {
      holder: input.hintHolder ?? 'Mom',
      category: 'other',
      title: input.files[0]?.name.replace(/\.[^.]+$/, '') || 'Uploaded Family Document',
      issuer: '',
      policyNumber: '',
      nominee: '',
      principalAmount: 0,
      currentValue: 0,
      sumAssured: 0,
      maturityAmount: 0,
      premiumAmount: 0,
      premiumFrequency: 'yearly',
      interestRate: null,
      startDate: '',
      nextDueDate: '',
      maturityDate: '',
      status: 'active',
      plainSummary: 'Document uploaded and saved. Add your OPENAI_API_KEY to enable automatic AI reading, or fill in the details below.',
      earlyExitRules: '',
      claimChecklist: '',
      rawExtractedText: combinedText,
      confidenceNote: 'AI extraction skipped because OPENAI_API_KEY is not configured.',
      uploadedDocuments: input.uploadedDocuments,
    };
  }

  const systemPrompt = `You are an expert Indian personal finance, KYC, banking, and government-employee wealth translator helping a son/daughter organize and understand their parents' (Mom & Dad) identity documents (Aadhaar, PAN, Voter ID), bank passbooks/accounts, bonds, insurance policies, FDs, post-office schemes, and pension documents.

Read ALL provided document text and/or document photos carefully.
Return ONLY valid JSON matching this exact schema:
{
  "holder": "Mom" | "Dad" | "Joint",
  "category": "identity_kyc" | "bank_account" | "health_insurance" | "life_insurance" | "govt_bond" | "post_office" | "fd_rd" | "pension_govt" | "other",
  "title": "Short clear document or instrument name (e.g. 'Mom Aadhaar Card', 'Mom PAN Card', 'SBI Pension Savings Account', 'LIC Jeevan Anand Policy', 'Star Health Optima')",
  "issuer": "Institution/Authority name (e.g. 'UIDAI', 'Income Tax Dept', 'SBI', 'LIC of India', 'India Post', 'RBI', 'CGHS')",
  "policyNumber": "Aadhaar/PAN/Account/IFSC/Policy/Certificate/Bond/PPO number or empty string",
  "nominee": "Nominee name and relation if visible, else empty string",
  "principalAmount": number (0 if N/A or unknown),
  "currentValue": number (account balance / current value in INR, 0 if N/A or unknown),
  "sumAssured": number (coverage or basic sum assured in INR, 0 if N/A or unknown),
  "maturityAmount": number (projected/fixed maturity payout in INR, 0 if N/A or unknown),
  "premiumAmount": number (recurring installment/premium in INR, 0 if one-time/N/A or unknown),
  "premiumFrequency": "monthly" | "quarterly" | "half_yearly" | "yearly" | "one_time" | "none",
  "interestRate": number | null,
  "startDate": "YYYY-MM-DD" or "",
  "nextDueDate": "YYYY-MM-DD" or "",
  "maturityDate": "YYYY-MM-DD" or "",
  "status": "active" | "matured" | "paid_up" | "closed",
  "plainSummary": "2-4 jargon-free sentences explaining what this document/policy is, who it belongs to, key IDs/IFSC/branch/address, and what money or coverage applies.",
  "earlyExitRules": "1-3 sentences explaining KYC update/linking notes (for ID/Bank) or surrender/early-withdrawal/missed-premium rules (for bonds/insurance).",
  "claimChecklist": "Practical checklist of documents/steps needed at claim, banking, or maturity time (e.g. Aadhaar+PAN link status, nominee confirmation, tax notes 80C/10(10D)/80D).",
  "rawExtractedText": "Clean transcribed key text, IDs, IFSC, MICR, CIF, DOB, address, dates, clauses, and numbers read from the photo/PDF so future Q&A can reference exact facts.",
  "confidenceNote": "Short note telling the user which fields were clearly read vs which blurry/cropped numbers they should double-check."
}

Categorization Rules:
- Aadhaar Card, PAN Card, Voter ID, Passport, Ration Card, Senior Citizen Card -> category = "identity_kyc", premiumFrequency = "none".
- Bank Passbook, Account Statement, Cancelled Cheque, Debit/ATM letter -> category = "bank_account", include Account No + IFSC + Branch in policyNumber & rawExtractedText.
- Health/Mediclaim/CGHS/Star/Niva Bupa/New India Health -> "health_insurance".
- LIC / Term Life / Endowment / ULIP -> "life_insurance".
- RBI Floating Rate / SGB / Govt Bonds -> "govt_bond".
- Post Office MIS / SCSS / NSC / KVP / PPF -> "post_office".
- Convert Indian date formats (DD/MM/YYYY, DD-MMM-YYYY) to YYYY-MM-DD.
- Convert Lakhs/Crores into plain INR numbers (e.g. 5 Lakhs -> 500000).
- If holder is unclear from the name (Mrs./Smt./Devi -> Mom, Mr./Shri -> Dad), default to the user's hint (${input.hintHolder ?? 'Mom'}).
- Never invent ID numbers, policy numbers, or dates not visible in the document; leave empty string or 0 and mention in confidenceNote.`;

  const userContent: Array<Record<string, unknown>> = [
    {
      type: 'text',
      text: [
        input.hintHolder ? `Holder hint: ${input.hintHolder}` : '',
        input.userNote ? `User context note: ${input.userNote}` : '',
        combinedText ? `Extracted document text:\n${combinedText}` : 'No selectable PDF text; please read the attached images carefully.',
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];

  for (const img of imageParts.slice(0, 5)) {
    userContent.push({
      type: 'image_url',
      image_url: { url: img.dataUrl, detail: 'high' },
    });
  }

  const model = resolveOpenAIModel('smart');
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`OpenAI extraction failed (${response.status}): ${errText.slice(0, 200)}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const raw = payload.choices?.[0]?.message?.content?.trim();
  if (!raw) throw new Error('Empty AI extraction response.');

  const cleaned = raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const parsed = JSON.parse(cleaned) as Record<string, unknown>;

  const holderRaw = String(parsed.holder ?? input.hintHolder ?? 'Mom') as FamilyHolder;
  const catRaw = String(parsed.category ?? 'other') as FamilyInstrumentCategory;
  const freqRaw = String(parsed.premiumFrequency ?? 'yearly') as PremiumFrequency;
  const statusRaw = String(parsed.status ?? 'active') as PolicyStatus;

  const safeNum = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const safeDate = (v: unknown) => {
    const s = String(v ?? '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  };

  return {
    holder: VALID_HOLDERS.has(holderRaw) ? holderRaw : (input.hintHolder ?? 'Mom'),
    category: VALID_CATEGORIES.has(catRaw) ? catRaw : 'other',
    title: String(parsed.title ?? '').trim() || input.files[0]?.name || 'Family Bond / Policy',
    issuer: String(parsed.issuer ?? '').trim(),
    policyNumber: String(parsed.policyNumber ?? '').trim(),
    nominee: String(parsed.nominee ?? '').trim(),
    principalAmount: safeNum(parsed.principalAmount),
    currentValue: safeNum(parsed.currentValue),
    sumAssured: safeNum(parsed.sumAssured),
    maturityAmount: safeNum(parsed.maturityAmount),
    premiumAmount: safeNum(parsed.premiumAmount),
    premiumFrequency: VALID_FREQUENCIES.has(freqRaw) ? freqRaw : 'yearly',
    interestRate:
      parsed.interestRate !== null && parsed.interestRate !== undefined && Number.isFinite(Number(parsed.interestRate))
        ? Number(parsed.interestRate)
        : null,
    startDate: safeDate(parsed.startDate),
    nextDueDate: safeDate(parsed.nextDueDate),
    maturityDate: safeDate(parsed.maturityDate),
    status: VALID_STATUSES.has(statusRaw) ? statusRaw : 'active',
    plainSummary: String(parsed.plainSummary ?? '').trim(),
    earlyExitRules: String(parsed.earlyExitRules ?? '').trim(),
    claimChecklist: String(parsed.claimChecklist ?? '').trim(),
    rawExtractedText: [combinedText, String(parsed.rawExtractedText ?? '').trim()].filter(Boolean).join('\n\n'),
    confidenceNote: String(parsed.confidenceNote ?? 'Please review extracted amounts and dates before saving.').trim(),
    uploadedDocuments: input.uploadedDocuments,
  };
}

/**
 * Analyzes uploaded files either as a single combined instrument (front+back)
 * or separated per file (for mixed Aadhaar + PAN + Bank + Insurance mobile uploads).
 */
export async function analyzeBatchDocuments(input: {
  files: InputUploadFile[];
  uploadedDocuments: FamilyDocument[];
  hintHolder?: FamilyHolder;
  userNote?: string;
  separateMode?: 'auto_split' | 'single';
}): Promise<ExtractedBondDraft[]> {
  if (input.separateMode === 'auto_split' && input.files.length > 1) {
    const concurrency = 3;
    const drafts = new Array<ExtractedBondDraft>(input.files.length);
    let nextIdx = 0;

    async function worker() {
      while (nextIdx < input.files.length) {
        const idx = nextIdx++;
        const doc = input.uploadedDocuments[idx];
        drafts[idx] = await analyzeUploadedBondDocuments({
          files: [input.files[idx]],
          uploadedDocuments: doc ? [doc] : [],
          hintHolder: input.hintHolder,
          userNote: input.userNote,
        });
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(concurrency, input.files.length) }, () => worker()),
    );
    return drafts;
  }

  const single = await analyzeUploadedBondDocuments({
    files: input.files,
    uploadedDocuments: input.uploadedDocuments,
    hintHolder: input.hintHolder,
    userNote: input.userNote,
  });
  return [single];
}

export async function askFamilyAdvisor(question: string): Promise<string> {
  const trimmed = question.trim();
  if (!trimmed) throw new Error('Enter a question to ask about your family vault.');

  const contextJson = await buildFamilyAiContext();
  return callOpenAI({
    tier: 'smart',
    temperature: 0.2,
    timeoutMs: 30_000,
    system: `You are VIRA Family Wealth & Bonds Advisor for an Indian household where Mom and Dad are Indian government employees (Mom receives a pension and holds multiple old and recent bonds, health insurance, LIC/life policies, and small savings).
The user relies on you to explain things clearly without financial jargon.

Instructions:
- Answer using ONLY the saved Family Vault data provided in the context JSON whenever citing policy numbers, ₹ amounts, dates, holders, nominees, or monthly pension/expense totals.
- Format Indian currency cleanly (e.g. ₹1,25,000).
- If a detail is missing from the saved records (e.g. nominee not filled in, maturity date missing), explicitly point out that gap so the user can check the paper bond.
- Keep answers clear, structured with short bullet points when summarizing multiple policies, and practical.`,
    user: JSON.stringify({ question: trimmed, familyVault: JSON.parse(contextJson) }),
  });
}
