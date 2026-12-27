import { PDFParse } from 'pdf-parse';
import { callLocalOllamaChat, detectLocalOllama, extractCleanJsonText } from '@/lib/ai/ollama';
import { callOpenAI, resolveOpenAIModel } from '@/lib/ai/openai';
import { buildFamilyAiContext } from './db';
import { runLocalImageOcr } from './localOcr';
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
  'official_doc',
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
  preExtractedText?: string;
}

const MAX_OPENAI_PDF_BYTES = 3.5 * 1024 * 1024;

export function cleanExtractedPdfText(raw: string): string {
  return String(raw ?? '')
    .replace(/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/gm, '')
    .trim();
}

export async function extractPdfText(bytes: Buffer): Promise<string> {
  const parser = new PDFParse({ data: bytes });
  try {
    const result = await parser.getText();
    return cleanExtractedPdfText(result.text ?? '');
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

function inferFallbackCategory(filename: string, text: string): FamilyInstrumentCategory {
  const haystack = `${filename} ${text}`.toLowerCase().replace(/[_-]+/g, ' ');
  if (/aadhaar|aadhar|uidai|\bpan\b|income tax|passport|voter|epic|ration|senior citizen|kyc/.test(haystack)) {
    return 'identity_kyc';
  }
  if (/passbook|bank|ifsc|micr|savings|account statement|cheque|sbi|hdfc|icici|axis|canara|pnb|boi/.test(haystack)) {
    return 'bank_account';
  }
  if (/health|mediclaim|cghs|star health|niva bupa|hospital|80d/.test(haystack)) {
    return 'health_insurance';
  }
  if (/\blic\b|jeevan|endowment|term plan|life insurance|ulip|policy/.test(haystack)) {
    return 'life_insurance';
  }
  if (/bond|rbi|sgb|sovereign gold/.test(haystack)) {
    return 'govt_bond';
  }
  if (/post office|scss|ppf|nsc|kvp|mis|postal/.test(haystack)) {
    return 'post_office';
  }
  if (/pension|ppo|gpf|gratuity/.test(haystack)) {
    return 'pension_govt';
  }
  if (/fixed deposit|\bfd\b|\brd\b|recurring deposit/.test(haystack)) {
    return 'fd_rd';
  }
  if (/official|office|service|appointment|joining|relieving|order|circular|certificate|letter|affidavit|property|deed|registry|govt/.test(haystack)) {
    return 'official_doc';
  }
  return 'other';
}

function buildFallbackDraft(input: {
  files: InputUploadFile[];
  uploadedDocuments: FamilyDocument[];
  hintHolder?: FamilyHolder;
  combinedText: string;
  reason: string;
}): ExtractedBondDraft {
  const firstFile = input.files[0]?.name ?? 'Uploaded Family Document';
  const cleanTitle = firstFile.replace(/\.[^.]+$/, '') || 'Uploaded Family Document';
  const category = inferFallbackCategory(firstFile, input.combinedText);
  return {
    holder: input.hintHolder ?? 'Mom',
    category,
    title: cleanTitle,
    issuer: '',
    policyNumber: '',
    nominee: '',
    principalAmount: 0,
    currentValue: 0,
    sumAssured: 0,
    maturityAmount: 0,
    premiumAmount: 0,
    premiumFrequency: category === 'identity_kyc' || category === 'bank_account' || category === 'official_doc' ? 'none' : 'yearly',
    interestRate: null,
    startDate: '',
    nextDueDate: '',
    maturityDate: '',
    status: 'active',
    plainSummary: input.combinedText
      ? `Document stored in cloud DB. Review extracted details below (${input.reason}).`
      : `Document stored in cloud DB, but automatic AI reading could not complete (${input.reason}). You can review and save details manually.`,
    earlyExitRules: '',
    claimChecklist: '',
    rawExtractedText: input.combinedText,
    confidenceNote: input.reason,
    uploadedDocuments: input.uploadedDocuments,
  };
}

export async function analyzeUploadedBondDocuments(input: {
  files: InputUploadFile[];
  uploadedDocuments: FamilyDocument[];
  hintHolder?: FamilyHolder;
  userNote?: string;
}): Promise<ExtractedBondDraft> {
  const textParts: string[] = [];
  const imageParts: Array<{ name: string; dataUrl: string; base64: string }> = [];
  const pdfFileParts: Array<{ name: string; dataUrl: string }> = [];

  const ollamaCaps = await detectLocalOllama();

  for (const f of input.files) {
    if (f.mimeType === 'application/pdf') {
      const pdfText =
        typeof f.preExtractedText === 'string'
          ? cleanExtractedPdfText(f.preExtractedText)
          : await extractPdfText(f.bytes).catch(() => '');
      if (pdfText) {
        textParts.push(`--- PDF: ${f.name} ---\n${pdfText.slice(0, 14_000)}`);
      } else {
        textParts.push(`--- PDF: ${f.name} (scanned/no selectable text) ---`);
      }
      if (pdfText.length < 40 && f.bytes.byteLength > 0 && f.bytes.byteLength <= MAX_OPENAI_PDF_BYTES) {
        pdfFileParts.push({
          name: f.name,
          dataUrl: `data:application/pdf;base64,${f.bytes.toString('base64')}`,
        });
      }
    } else if (f.mimeType.startsWith('image/')) {
      let pageText = typeof f.preExtractedText === 'string' ? cleanExtractedPdfText(f.preExtractedText) : '';
      // If text is sparse and Ollama doesn't have a vision model, extract text locally with Windows OCR ($0).
      if (pageText.length < 30 && !ollamaCaps.bestVisionModel) {
        const ocrText = await runLocalImageOcr(f.bytes, f.mimeType).catch(() => '');
        if (ocrText) pageText = ocrText;
      }
      if (pageText) {
        textParts.push(`--- Page: ${f.name} ---\n${pageText.slice(0, 14_000)}`);
      }
      const base64 = f.bytes.toString('base64');
      imageParts.push({
        name: f.name,
        dataUrl: `data:${f.mimeType};base64,${base64}`,
        base64,
      });
    }
  }

  const combinedText = textParts.join('\n\n').trim();
  const realTextChars = textParts
    .filter((p) => !p.endsWith('(scanned/no selectable text) ---'))
    .join('\n')
    .trim().length;
  const apiKey = process.env.OPENAI_API_KEY;

  const hasReadableContent =
    realTextChars > 0 ||
    imageParts.length > 0 ||
    pdfFileParts.length > 0;

  if (!hasReadableContent) {
    return buildFallbackDraft({
      files: input.files,
      uploadedDocuments: input.uploadedDocuments,
      hintHolder: input.hintHolder,
      combinedText,
      reason: 'PDF had no selectable text and exceeded 3.5 MB for inline vision parsing.',
    });
  }

  if (!apiKey && !ollamaCaps.available) {
    return buildFallbackDraft({
      files: input.files,
      uploadedDocuments: input.uploadedDocuments,
      hintHolder: input.hintHolder,
      combinedText,
      reason: 'Neither local Ollama nor OPENAI_API_KEY is configured.',
    });
  }

  const systemPrompt = `You are an expert Indian personal finance, KYC, banking, and government-employee wealth translator helping a son/daughter organize and understand their parents' (Mom & Dad) identity documents (Aadhaar, PAN, Voter ID), bank passbooks/accounts, bonds, insurance policies, FDs, post-office schemes, and pension documents.

Read ALL provided document text and/or document photos carefully.
Return ONLY valid JSON matching this exact schema:
{
  "holder": "Mom" | "Dad" | "Joint",
  "category": "identity_kyc" | "bank_account" | "official_doc" | "health_insurance" | "life_insurance" | "govt_bond" | "post_office" | "fd_rd" | "pension_govt" | "other",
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
- Official letters, government office orders, service book pages, appointment/promotion/transfer memos, employment/retirement letters, property/legal certificates -> category = "official_doc", premiumFrequency = "none".
- Health/Mediclaim/CGHS/Star/Niva Bupa/New India Health -> "health_insurance".
- LIC / Term Life / Endowment / ULIP -> "life_insurance".
- RBI Floating Rate / SGB / Govt Bonds -> "govt_bond".
- Post Office MIS / SCSS / NSC / KVP / PPF -> "post_office".
- Convert Indian date formats (DD/MM/YYYY, DD-MMM-YYYY) to YYYY-MM-DD.
- Convert Lakhs/Crores into plain INR numbers (e.g. 5 Lakhs -> 500000).
- If holder is unclear from the name (Mrs./Smt./Devi -> Mom, Mr./Shri -> Dad), default to the user's hint (${input.hintHolder ?? 'Mom'}).
- Never invent ID numbers, policy numbers, or dates not visible in the document; leave empty string or 0 and mention in confidenceNote.`;

  const textOnlyPrompt = [
    `Filename: ${input.files.map((f) => f.name).join(', ')}`,
    input.hintHolder ? `Holder hint: ${input.hintHolder}` : '',
    input.userNote ? `User context note: ${input.userNote}` : '',
    combinedText ? `Extracted document text:\n${combinedText}` : 'No selectable PDF text; please read the attached images carefully.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const userContent: Array<Record<string, unknown>> = [
    {
      type: 'text',
      text: textOnlyPrompt,
    },
  ];

  for (const img of imageParts.slice(0, 5)) {
    userContent.push({
      type: 'image_url',
      image_url: { url: img.dataUrl, detail: 'high' },
    });
  }

  for (const pdf of pdfFileParts.slice(0, 3)) {
    userContent.push({
      type: 'file',
      file: {
        filename: pdf.name,
        file_data: pdf.dataUrl,
      },
    });
  }

  let parsed: Record<string, unknown> | null = null;
  let usedLocalModel: string | null = null;

  // 1. Try local Ollama FIRST ($0 cost) when either a vision model is installed
  //    or local PDF/Windows-OCR extraction produced readable text (>= 25 chars).
  if (ollamaCaps.available) {
    const localSystemPrompt = `Classify ONE scanned Indian family/official document page from its OCR text. Never copy an example word if it is not present in the OCR text.
Return strict JSON:
{
  "holder": "Mom" | "Dad" | "Joint",
  "category": "identity_kyc" | "bank_account" | "official_doc" | "health_insurance" | "life_insurance" | "govt_bond" | "post_office" | "fd_rd" | "pension_govt" | "other",
  "title": "<Exact short document title matching THIS OCR text ONLY>",
  "issuer": "<Bank, Authority, Insurer, or Govt Department seen in OCR>",
  "policyNumber": "<ID/PAN/Aadhaar/Account/IFSC/Policy/Memo number seen in OCR or empty string>",
  "nominee": "<Nominee name if visible else empty string>",
  "principalAmount": 0,
  "currentValue": 0,
  "sumAssured": 0,
  "maturityAmount": 0,
  "premiumAmount": 0,
  "premiumFrequency": "monthly" | "quarterly" | "half_yearly" | "yearly" | "one_time" | "none",
  "interestRate": null,
  "startDate": "YYYY-MM-DD or empty",
  "nextDueDate": "YYYY-MM-DD or empty",
  "maturityDate": "YYYY-MM-DD or empty",
  "status": "active",
  "plainSummary": "<1-2 concise factual sentences describing ONLY what appears in this page>"
}
Classification rules:
- Use "identity_kyc" ONLY for Aadhaar, UIDAI, PAN, Income Tax Card, Passport, Voter ID, Driving License.
- Use "bank_account" for passbooks, bank statements, IFSC/MICR, cheques, savings/current accounts.
- Use "official_doc" for government orders, service books, appointment/promotion memos, office letters, certificates, affidavits, property/legal deeds.
- Use "life_insurance" for LIC or life policies; "health_insurance" for mediclaim/CGHS/hospital insurance.
- Use "govt_bond" for RBI/SGB/govt bonds; "post_office" for MIS/SCSS/NSC/KVP/PPF; "fd_rd" for fixed/recurring deposits; "pension_govt" for PPO/pension/GPF.
- Infer holder from gender/title prefixes (Smt/Mrs/Devi -> Mom; Shri/Mr/Sri -> Dad) or default to ${input.hintHolder ?? 'Mom'}.`;

    try {
      if (ollamaCaps.bestVisionModel && imageParts.length > 0) {
        const localRaw = await callLocalOllamaChat({
          model: ollamaCaps.bestVisionModel,
          system: localSystemPrompt,
          user: textOnlyPrompt.slice(0, 6_000),
          imagesBase64: imageParts.slice(0, 3).map((i) => i.base64),
          temperature: 0.1,
          maxTokens: 280,
          jsonMode: true,
          timeoutMs: 90_000,
        });
        parsed = JSON.parse(extractCleanJsonText(localRaw)) as Record<string, unknown>;
        usedLocalModel = ollamaCaps.bestVisionModel;
      } else if (realTextChars >= 25 && ollamaCaps.bestTextModel) {
        const localRaw = await callLocalOllamaChat({
          model: ollamaCaps.bestTextModel,
          system: localSystemPrompt,
          user: textOnlyPrompt.slice(0, 6_000),
          temperature: 0.1,
          maxTokens: 280,
          jsonMode: true,
          timeoutMs: 90_000,
        });
        parsed = JSON.parse(extractCleanJsonText(localRaw)) as Record<string, unknown>;
        usedLocalModel = ollamaCaps.bestTextModel;
      }
    } catch (ollamaErr) {
      console.warn(
        '[family/ai] Local Ollama extraction failed, falling back:',
        ollamaErr instanceof Error ? ollamaErr.message : String(ollamaErr),
      );
      parsed = null;
    }
  }

  // 2. Fallback to OpenAI (for image-only scans without OCR/vision or when Ollama isn't running).
  if (!parsed) {
    if (!apiKey) {
      return buildFallbackDraft({
        files: input.files,
        uploadedDocuments: input.uploadedDocuments,
        hintHolder: input.hintHolder,
        combinedText,
        reason: realTextChars > 0
          ? 'Local Ollama could not parse JSON and OPENAI_API_KEY is missing.'
          : 'Scanned image yielded minimal OCR text and no OpenAI Vision key is configured.',
      });
    }

    const model = resolveOpenAIModel('smart');
    try {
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
        throw new Error(`OpenAI extraction failed (${response.status}): ${errText.slice(0, 160)}`);
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = payload.choices?.[0]?.message?.content?.trim();
      if (!raw) throw new Error('Empty AI extraction response.');

      parsed = JSON.parse(extractCleanJsonText(raw)) as Record<string, unknown>;
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'OpenAI extraction failed';
      console.warn('[family/ai] Falling back to heuristic draft:', reason);
      return buildFallbackDraft({
        files: input.files,
        uploadedDocuments: input.uploadedDocuments,
        hintHolder: input.hintHolder,
        combinedText,
        reason,
      });
    }
  }

  const holderRaw = String(parsed.holder ?? input.hintHolder ?? 'Mom') as FamilyHolder;
  const catRaw = String(parsed.category ?? 'other') as FamilyInstrumentCategory;
  const freqRaw = String(parsed.premiumFrequency ?? 'yearly') as PremiumFrequency;
  const statusRaw = String(parsed.status ?? 'active') as PolicyStatus;

  let resolvedCategory: FamilyInstrumentCategory = VALID_CATEGORIES.has(catRaw) ? catRaw : 'other';
  let resolvedTitle = String(parsed.title ?? '').trim() || input.files[0]?.name || 'Family Bond / Policy';
  const lowOcr = combinedText.toLowerCase();

  // Guard against small local models defaulting non-Aadhaar pages to "Aadhaar Card" / "identity_kyc"
  const mentionsAadhaar = /aadhaar|aadhar|uidai|unique identification/.test(lowOcr);
  const mentionsPan = /permanent account|income tax department/.test(lowOcr);
  const mentionsKyc =
    mentionsAadhaar || mentionsPan || /\bpassport\b|\bvoter\b|\belection commission\b|\bdriving licen/.test(lowOcr);

  if (resolvedCategory === 'identity_kyc' && !mentionsKyc && realTextChars >= 25) {
    const fallbackCat = inferFallbackCategory(input.files[0]?.name ?? '', combinedText);
    if (fallbackCat !== 'identity_kyc') {
      resolvedCategory = fallbackCat;
    }
  }
  if (/aadhaar/i.test(resolvedTitle) && !mentionsAadhaar && realTextChars >= 25) {
    if (mentionsPan) {
      resolvedTitle = `${VALID_HOLDERS.has(holderRaw) ? holderRaw : (input.hintHolder ?? 'Mom')} PAN Card`;
    } else {
      const cleanName = (input.files[0]?.name ?? 'Document').replace(/\.[^.]+$/, '');
      resolvedTitle = String(parsed.issuer ?? '').trim()
        ? `${String(parsed.issuer).trim()} (${cleanName})`
        : cleanName;
    }
  }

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
    category: resolvedCategory,
    title: resolvedTitle,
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
    confidenceNote:
      String(parsed.confidenceNote ?? '').trim() ||
      (usedLocalModel
        ? `Classified locally via Ollama (${usedLocalModel}) for $0 — verify numbers before saving.`
        : 'Please review extracted amounts and dates before saving.'),
    uploadedDocuments: input.uploadedDocuments,
  };
}

function mergeMatchingDrafts(drafts: ExtractedBondDraft[]): ExtractedBondDraft[] {
  if (drafts.length <= 1) return drafts;
  const merged: ExtractedBondDraft[] = [];
  for (const item of drafts) {
    const normPolicy = item.policyNumber.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const prev = merged[merged.length - 1];
    const prevNorm = prev ? prev.policyNumber.replace(/[^A-Za-z0-9]/g, '').toUpperCase() : '';
    if (
      prev &&
      normPolicy.length >= 5 &&
      normPolicy === prevNorm &&
      prev.category === item.category &&
      prev.holder === item.holder
    ) {
      prev.uploadedDocuments = [...prev.uploadedDocuments, ...item.uploadedDocuments];
      prev.rawExtractedText = [prev.rawExtractedText, item.rawExtractedText].filter(Boolean).join('\n\n');
      if (item.plainSummary && !prev.plainSummary.includes(item.plainSummary)) {
        prev.plainSummary = `${prev.plainSummary}\n${item.plainSummary}`.trim();
      }
      prev.currentValue = Math.max(prev.currentValue, item.currentValue);
      prev.principalAmount = Math.max(prev.principalAmount, item.principalAmount);
      prev.sumAssured = Math.max(prev.sumAssured, item.sumAssured);
      prev.maturityAmount = Math.max(prev.maturityAmount, item.maturityAmount);
      prev.premiumAmount = Math.max(prev.premiumAmount, item.premiumAmount);
      prev.nominee = prev.nominee || item.nominee;
      prev.nextDueDate = prev.nextDueDate || item.nextDueDate;
      prev.maturityDate = prev.maturityDate || item.maturityDate;
    } else {
      merged.push({ ...item });
    }
  }
  return merged;
}

/**
 * Analyzes uploaded files either as a single combined instrument (front+back)
 * or separated per file/page (for mixed Aadhaar + PAN + Bank + Official + Bond uploads).
 */
export async function analyzeBatchDocuments(input: {
  files: InputUploadFile[];
  uploadedDocuments: FamilyDocument[];
  hintHolder?: FamilyHolder;
  userNote?: string;
  separateMode?: 'auto_split' | 'single';
}): Promise<ExtractedBondDraft[]> {
  if (input.separateMode === 'auto_split' && input.files.length > 1) {
    const ollamaCaps = await detectLocalOllama();
    // Local Ollama runs serially on one GPU/CPU; keep concurrency=1 so prompts don't queue & timeout.
    const concurrency = ollamaCaps.available ? 1 : 3;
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
    return mergeMatchingDrafts(drafts);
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
    preferLocal: true,
    temperature: 0.2,
    timeoutMs: 45_000,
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
