import type { RawSignal, YcCompanyRecord } from './sources';
import type {
  GlobalStartupReport,
  IndustryBoomStat,
  IndustryStartupSample,
  LanguageTrend,
  LocalLlmBuildSummary,
  RadarRegion,
  RegionalBrief,
  VerticalConvergence,
} from './types';

interface VerticalRule {
  name: string;
  pattern: RegExp;
  opportunity: string;
}

interface SectorRule {
  industry: string;
  ycPattern: RegExp;
  signalPattern: RegExp;
  boringWedgeHint: string;
}

const SECTOR_RULES: SectorRule[] = [
  {
    industry: 'B2B Ops & SaaS',
    ycPattern: /\b(b2b|operations|supply chain|logistics|productivity|legal|sales|recruiting|real estate|construction|government)\b/i,
    signalPattern: /\b(b2b|saas|erp|crm|logistics|freight|supply chain|invoice|procurement|legal|workflow|operations|smb|bpo)\b/i,
    boringWedgeHint: 'Crowded in generic chat tools, but boring industry niches (freight, auto shops, construction, local ops) still pay well.',
  },
  {
    industry: 'AI Infra & DevTools',
    ycPattern: /\b(developer tools|engineering|infrastructure|devtools|security|open source|cloud|data)\b/i,
    signalPattern: /\b(sdk|cli|compiler|debugger|observability|testing|evals|benchmark|sandbox|agent|harness|ollama|vllm|security|cve)\b/i,
    boringWedgeHint: 'Geography does not matter here. Open-source CLI tools, testing harnesses, and agent guardrails win globally.',
  },
  {
    industry: 'Fintech',
    ycPattern: /\b(fintech|payments|banking|treasury|accounting|crypto|wealth|lending|finance)\b/i,
    signalPattern: /\b(fintech|payments|treasury|banking|accounting|tax|payroll|crypto|stablecoin|lending|checkout)\b/i,
    boringWedgeHint: 'Consumer fintech is brutal; B2B invoice reconciliation, tax/compliance checks, and treasury ops are where budgets sit.',
  },
  {
    industry: 'Insurance & Risk',
    ycPattern: /\b(insurance|insurtech|compliance|risk|fraud)\b/i,
    signalPattern: /\b(insurance|insurtech|claims|underwriting|actuarial|policy|risk|kyc|aml|compliance|fraud|audit)\b/i,
    boringWedgeHint: 'Messy rules and paperwork keep Silicon Valley tourists away — high margins for automated claims & compliance tools.',
  },
  {
    industry: 'E-commerce & Consumer',
    ycPattern: /\b(consumer|retail|e-?commerce|marketplace|creator|media|gaming|food|travel|education)\b/i,
    signalPattern: /\b(e-?commerce|shopify|retail|marketplace|storefront|checkout|creator|consumer|ugc|merch)\b/i,
    boringWedgeHint: 'Consumer apps need huge ad spend; the safer wedge is backend B2B tools for sellers (returns, catalog QA, pricing).',
  },
  {
    industry: 'Healthcare & Bio',
    ycPattern: /\b(healthcare|biotech|medical|therapeutics|diagnostics|pharma|health)\b/i,
    signalPattern: /\b(healthcare|medical|clinic|patient|patient|ehr|biotech|pharma|diagnostics|hospital|hipaa)\b/i,
    boringWedgeHint: 'Hard to sell cold from abroad, except for private/local AI documentation and billing-code automation.',
  },
  {
    industry: 'Robotics, Defense & Hardware',
    ycPattern: /\b(robotics|industrials|manufacturing|defense|aerospace|hardware|energy|climate)\b/i,
    signalPattern: /\b(defense|defence|drone|uav|robotics|hardware|autonomous|sensor|quantum|manufacturing|energy|grid)\b/i,
    boringWedgeHint: 'Fast-growing in US/Germany/Ukraine. Software-only entry point: simulation, telemetry, and automated hardware QA.',
  },
];

const VERTICAL_RULES: VerticalRule[] = [
  {
    name: 'AI Agents & Workflow Automation',
    pattern: /\b(agent|agentic|workflow|orchestrat|copilot|mcp|automation|autonomous|harness|browser[- ]use|playwright)\b/i,
    opportunity: 'Build single-job agents that finish messy multi-step tasks reliably instead of generic chat boxes.',
  },
  {
    name: 'Vertical B2B & Ops SaaS',
    pattern: /\b(b2b|saas|erp|crm|logistics|freight|clinic|insurance|compliance|invoice|procurement|supply chain|legal|mrr|smb)\b/i,
    opportunity: 'Target boring industries (claims, freight, clinics, local ops) where AI replaces manual spreadsheets.',
  },
  {
    name: 'Developer Infra & DevTools',
    pattern: /\b(sdk|cli|compiler|debugger|observability|telemetry|testing|evals|benchmark|sandbox|deploy|postgres|sqlite|rust|typescript)\b/i,
    opportunity: 'Turn daily developer pain (testing, evals, CI speed, local DB tools) into fast CLI/SDK tools.',
  },
  {
    name: 'Open-Weight AI & Local Inference',
    pattern: /\b(qwen|deepseek|llama|gguf|vllm|inference|quantiz|local llm|ollama|llama\.cpp|weights|fine[- ]tune|mlx)\b/i,
    opportunity: 'Sell private/on-prem workflows to businesses that cannot send sensitive files to cloud AI APIs.',
  },
  {
    name: 'Defense, Robotics & Hardware',
    pattern: /\b(defense|defence|drone|uav|robotics|hardware|autonomous vehicle|sensor|quantum|semiconductor|manufacturing|energy|grid)\b/i,
    opportunity: 'Build control planes, simulation, and QA pipelines for robotics, drones, and industrial hardware teams.',
  },
  {
    name: 'Fintech, Compliance & Risk',
    pattern: /\b(fintech|payments|treasury|underwriting|fraud|kyc|aml|banking|crypto|stablecoin|tax|accounting|audit)\b/i,
    opportunity: 'Automated reconciliation, fraud checks, and compliance controls for SMBs.',
  },
  {
    name: 'Cybersecurity & Auth',
    pattern: /\b(security|cve|zero[- ]day|vulnerability|auth|oauth|pentest|ransomware|sandbox|secret|encryption|soc2)\b/i,
    opportunity: 'AppSec scanners, compliance evidence automation, and permission guardrails for AI agents.',
  },
];

const USER_STACK_FIT_RE =
  /\b(\.net|c#|csharp|python|playwright|automation|agent|workflow|security|testing|evals|saas|api|backend|qa)\b/i;

const LOCAL_LLM_RE =
  /\b(ollama|llama\.cpp|llamacpp|vllm|gguf|local[- ]llm|localllama|mlx|lm[- ]?studio|quantiz|on[- ]prem|open[- ]weight|qwen|deepseek|gemma)\b/i;

function classifyVertical(signal: RawSignal): VerticalRule | null {
  const hay = `${signal.title} ${signal.description} ${signal.metric}`;
  for (const rule of VERTICAL_RULES) {
    if (rule.pattern.test(hay)) return rule;
  }
  return null;
}

function buildIndustryBoom(
  signals: RawSignal[],
  ycCompanies: YcCompanyRecord[],
  previousReport?: GlobalStartupReport | null,
): IndustryBoomStat[] {
  const totalYc = ycCompanies.length || 1;
  const prevMap = new Map((previousReport?.industryBoom ?? []).map((item) => [item.industry, item.liveSignalCount]));

  return SECTOR_RULES.map((sector) => {
    const ycMatches = ycCompanies.filter((c) => {
      if (sector.industry === 'E-commerce & Consumer' && /\b(inference|workstation|hardware|gpu|chip|robotics)\b/i.test(c.oneLiner)) {
        return false;
      }
      return sector.ycPattern.test(`${c.industries.join(' ')} ${c.oneLiner}`);
    });
    const liveMatches = signals.filter((s) =>
      sector.signalPattern.test(`${s.title} ${s.description} ${s.metric}`),
    );
    const earlyMatches = liveMatches.filter((s) => s.stage === 'early_signal');
    const ycBatchCount = ycMatches.length;
    const ycSharePct = ycCompanies.length ? Math.round((ycBatchCount / totalYc) * 100) : 0;
    const liveSignalCount = liveMatches.length;
    const previousCount = prevMap.has(sector.industry) ? (prevMap.get(sector.industry) ?? null) : null;
    const delta = previousCount !== null ? liveSignalCount - previousCount : null;

    let heatLevel: IndustryBoomStat['heatLevel'] = 'Steady';
    if (ycSharePct >= 35 || (ycBatchCount >= 60 && liveSignalCount >= 18)) {
      heatLevel = 'Crowded';
    } else if ((delta !== null && delta > 0) || ycSharePct >= 10 || liveSignalCount >= 10) {
      heatLevel = 'Booming';
    } else if (ycBatchCount <= 12 && liveSignalCount <= 8) {
      heatLevel = 'Niche';
    }

    // Build concrete startup samples: prioritize YC startups with clear 1-liners, then early live signals
    const samples: IndustryStartupSample[] = [];
    const seenUrls = new Set<string>();
    for (const c of ycMatches) {
      if (samples.length >= 3) break;
      const key = c.url.toLowerCase();
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      samples.push({
        name: c.name,
        whatTheyBuild: c.oneLiner.slice(0, 140),
        url: c.url,
        source: `YC ${c.batch}`,
      });
    }
    for (const s of [...earlyMatches, ...liveMatches]) {
      if (samples.length >= 3) break;
      const key = s.url.toLowerCase();
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      samples.push({
        name: s.title.replace(/^YC [^:]+:\s*/i, '').slice(0, 65),
        whatTheyBuild: (s.description && s.description !== s.title ? s.description : s.title).slice(0, 140),
        url: s.url,
        source: s.source,
      });
    }

    return {
      industry: sector.industry,
      ycBatchCount,
      ycSharePct,
      liveSignalCount,
      earlySignalCount: earlyMatches.length,
      heatLevel,
      previousCount,
      delta,
      samples,
      boringWedgeHint: sector.boringWedgeHint,
    };
  }).sort((a, b) => b.ycBatchCount + b.liveSignalCount * 2 - (a.ycBatchCount + a.liveSignalCount * 2));
}

function buildLocalLlmSummary(signals: RawSignal[]): LocalLlmBuildSummary {
  const localSignals = signals
    .filter(
      (s) =>
        s.hintCategory === 'Local LLM Builds' ||
        s.source === 'Reddit r/LocalLLaMA' ||
        LOCAL_LLM_RE.test(`${s.title} ${s.description} ${s.source}`),
    )
    .sort((a, b) => {
      const aIsBuild = a.source === 'GitHub Local LLM' || a.source === 'Reddit r/LocalLLaMA' || a.source === 'HF Spaces' ? 1 : 0;
      const bIsBuild = b.source === 'GitHub Local LLM' || b.source === 'Reddit r/LocalLLaMA' || b.source === 'HF Spaces' ? 1 : 0;
      return bIsBuild - aIsBuild || (b.scoreHint ?? 0) - (a.scoreHint ?? 0);
    });

  const useCaseRules: Array<[string, RegExp]> = [
    ['Private Docs & RAG', /\b(rag|doc|pdf|knowledge|memory|obsidian|search|vector|ocr)\b/i],
    ['Local Coding & Terminal Agents', /\b(code|coding|cli|agent|mcp|harness|terminal|cursor|ide|swe)\b/i],
    ['Fast Inference & Quantization', /\b(vllm|llama\.cpp|gguf|mlx|ollama|quant|speed|server|api|router)\b/i],
    ['Voice, Vision & Edge UI', /\b(voice|tts|stt|whisper|vision|ui|chat|desktop|browser|svg|video)\b/i],
  ];

  const topUseCases = useCaseRules
    .filter(([, re]) => localSignals.some((s) => re.test(`${s.title} ${s.description}`)))
    .map(([label]) => label);

  if (topUseCases.length === 0) {
    topUseCases.push('Local Inference & Open-Weight Workflows');
  }

  return {
    topUseCases,
    builds: localSignals.slice(0, 6).map((s) => ({
      title: s.title,
      url: s.url,
      source: s.source,
      metric: s.metric,
      whatItDoes: (s.description && s.description !== s.title ? s.description : s.title).slice(0, 170),
    })),
  };
}

export function buildGlobalStartupReport(
  rawSignals: RawSignal[],
  languageTrends: LanguageTrend[],
  fetchedDate: string,
  generatedAt: string,
  ycCompanies: YcCompanyRecord[] = [],
  previousReport: GlobalStartupReport | null = null,
): GlobalStartupReport {
  const uniqueMap = new Map<string, RawSignal>();
  for (const s of rawSignals) {
    const key = s.url.trim().toLowerCase();
    if (!uniqueMap.has(key)) uniqueMap.set(key, s);
  }
  const signals = [...uniqueMap.values()];

  let earlySignalCount = 0;
  let communityCount = 0;
  let mediaCount = 0;
  for (const s of signals) {
    if (s.stage === 'early_signal') earlySignalCount += 1;
    else if (s.stage === 'community') communityCount += 1;
    else mediaCount += 1;
  }

  const verticalBuckets = new Map<string, { rule: VerticalRule; items: RawSignal[] }>();
  for (const s of signals) {
    const rule = classifyVertical(s);
    if (!rule) continue;
    const entry = verticalBuckets.get(rule.name) ?? { rule, items: [] };
    entry.items.push(s);
    verticalBuckets.set(rule.name, entry);
  }

  const hotVerticals: VerticalConvergence[] = [...verticalBuckets.values()]
    .map(({ rule, items }) => {
      const regions = [...new Set(items.map((i) => i.region))];
      const earlyCount = items.filter((i) => i.stage === 'early_signal').length;
      const nonGlobalRegions = regions.filter((r) => r !== 'Global').length;
      const convergenceScore = nonGlobalRegions * 18 + earlyCount * 5 + items.length * 2;
      const sorted = [...items].sort((a, b) => {
        const stageWeight = (st: RawSignal['stage']) => (st === 'early_signal' ? 2 : st === 'community' ? 1 : 0);
        return stageWeight(b.stage) - stageWeight(a.stage) || (b.scoreHint ?? 0) - (a.scoreHint ?? 0);
      });
      return {
        vertical: rule.name,
        signalCount: items.length,
        regions,
        earlyCount,
        convergenceScore,
        topExamples: sorted.slice(0, 3).map((i) => ({
          title: i.title,
          url: i.url,
          region: i.region,
          source: i.source,
        })),
        opportunity: rule.opportunity,
      };
    })
    .sort((a, b) => b.convergenceScore - a.convergenceScore)
    .slice(0, 5);

  const targetRegions: RadarRegion[] = [
    'USA / YC',
    'China',
    'Germany / EU',
    'Finland / Nordics',
    'Ukraine',
  ];

  const regionalBriefs: RegionalBrief[] = targetRegions.map((region) => {
    const items = signals.filter((s) => s.region === region);
    const earlyCount = items.filter((i) => i.stage === 'early_signal').length;
    const countsByVert = new Map<string, number>();
    for (const item of items) {
      const vert = classifyVertical(item)?.name;
      if (vert) countsByVert.set(vert, (countsByVert.get(vert) ?? 0) + 1);
    }
    const dominantVertical =
      [...countsByVert.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'General Tech / Startups';

    const topItem = [...items].sort((a, b) => {
      const sw = (st: RawSignal['stage']) => (st === 'early_signal' ? 2 : st === 'community' ? 1 : 0);
      return sw(b.stage) - sw(a.stage) || (b.scoreHint ?? 0) - (a.scoreHint ?? 0);
    })[0];

    return {
      region,
      signalCount: items.length,
      earlyCount,
      dominantVertical,
      topSignalTitle: topItem?.title ?? `No signals captured for ${region} this cycle`,
      topSignalUrl: topItem?.url ?? '',
    };
  });

  const industryBoom = buildIndustryBoom(signals, ycCompanies, previousReport);
  const localLlmBuilds = buildLocalLlmSummary(signals);

  const topYcIndustry = industryBoom[0];
  const nicheSectors = industryBoom.filter((i) => i.heatLevel === 'Niche' || i.industry === 'Insurance & Risk');
  const siliconValleyShift = topYcIndustry
    ? `SF & YC batch data (${ycCompanies.length || 'live'} startups) is heavily concentrated in ${topYcIndustry.industry} (${topYcIndustry.ycSharePct}% share), while open-source builders are pushing ${localLlmBuilds.topUseCases.slice(0, 2).join(' & ')}. Less crowded pockets right now: ${nicheSectors.map((n) => n.industry).slice(0, 2).join(' & ') || 'Insurance & Vertical Ops'}.`
    : 'Builders are shifting from generic chat wrappers toward vertical B2B agents, browser automation, and private local LLM tools.';

  const matchingSignals = signals.filter((s) => USER_STACK_FIT_RE.test(`${s.title} ${s.description}`));
  const topLang = languageTrends[0]?.language ?? 'Python';
  const risingLangList = languageTrends
    .slice(0, 4)
    .map((l) => `${l.language} (${l.sharePct}%)`)
    .join(', ');

  const fitVertCounts = new Map<string, number>();
  for (const s of matchingSignals) {
    const v = classifyVertical(s)?.name;
    if (v) fitVertCounts.set(v, (fitVertCounts.get(v) ?? 0) + 1);
  }
  const strongestFitVertical =
    [...fitVertCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ??
    hotVerticals[0]?.vertical ??
    'AI Agents & Workflow Automation';

  const gapToWatch = `7-day GitHub momentum leads with ${risingLangList || topLang}. TypeScript & Python power most agent tooling while Rust leads fast local/infra tools.`;

  const topConverged = hotVerticals[0];
  const recommendedAction = topConverged
    ? `Skip crowded consumer wrappers. Pick one boring B2B workflow in ${nicheSectors[0]?.industry || 'Insurance / B2B Ops'} or one tool gap in ${topConverged.vertical} and ship a small working prototype in 48 hours.`
    : 'Pick one boring B2B problem from the Sector Scoreboard below and build a small working tool.';

  return {
    generatedAt,
    fetchedDate,
    totalSignalsAnalyzed: signals.length,
    earlySignalCount,
    communityCount,
    mediaCount,
    topLanguage: topLang,
    siliconValleyShift,
    industryBoom,
    localLlmBuilds,
    hotVerticals,
    regionalBriefs,
    whereYouStand: {
      matchingSignalsCount: matchingSignals.length,
      strongestFitVertical,
      gapToWatch,
      recommendedAction,
    },
  };
}
