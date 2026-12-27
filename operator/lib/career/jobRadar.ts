import crypto from 'crypto';
import { getSchedulerDb } from '@/lib/scheduler/db';
import { parseFeedXml } from '@/lib/radar/sources';
import { getViraProfile } from '@/lib/vira/memory';

export type JobTrack = 'dotnet_fullstack' | 'automation_sdet' | 'backend_ai';

export interface CareerJobListing {
  id: string;
  title: string;
  company: string;
  location: string;
  remoteType: 'India / Hybrid' | 'Global Remote' | 'APAC / Remote';
  track: JobTrack;
  source: string;
  url: string;
  postedAt: string;
  isFresh48h: boolean;
  postingTiming: string;
  bestStrategy: string;
  matchScore: number;
  matchedSkills: string[];
  salaryHint: string;
  whyGoodFit: string;
  outreachDm: string;
}

export interface TargetCompanyPlaybook {
  name: string;
  segment: string;
  typicalBandLpa: string;
  whyTheyHireYourStack: string;
  careersUrl: string;
}

export interface MicroPrepModule {
  id: string;
  round: string;
  minutesPerNight: number;
  title: string;
  mustKnowTopics: string[];
  skipList: string;
}

export interface CareerJobRadarPayload {
  jobs: CareerJobListing[];
  lastSyncedAt: string | null;
  stale: boolean;
  refreshingInBackground?: boolean;
  sourceCount: number;
  targetCompanies: TargetCompanyPlaybook[];
  prepPlan: MicroPrepModule[];
  resumeUploaded: boolean;
}

const JOB_STALE_HOURS = 4;
const USER_AGENT = 'VIRA-Career-Radar/1.0 (+https://github.com/SoumyaSubhrajit/VIRA)';

const TARGET_COMPANIES: TargetCompanyPlaybook[] = [
  {
    name: 'Insurance & FinTech GCCs (Zurich, Aon, Allianz, Optum, Wells Fargo, Societe Generale)',
    segment: 'GCC / Enterprise .NET',
    typicalBandLpa: '12–18 LPA (at 2.5–4 YOE)',
    whyTheyHireYourStack: 'Heavy C# / .NET Core + SQL Server backends plus Playwright/Selenium QA automation teams; predictable hours and strong hike jumps from 6 LPA.',
    careersUrl: 'https://www.naukri.com/dotnet-developer-jobs?k=.net%20core%20playwright&experience=3',
  },
  {
    name: 'Indian InsurTech & FinTech Product (ACKO, Policybazaar, Groww, CRED, Bajaj Finserv)',
    segment: 'Product FinTech / InsurTech',
    typicalBandLpa: '13–20 LPA',
    whyTheyHireYourStack: 'High need for SDET / Automation + API reliability engineers who can build Playwright suites and backend services.',
    careersUrl: 'https://www.linkedin.com/jobs/search/?keywords=(.NET%20OR%20Playwright%20OR%20SDET)%20AND%20India&f_TPR=r86400',
  },
  {
    name: 'Global Engineering Consultancies & SaaS (EPAM, Thoughtworks, Nagarro, GlobalLogic, Persistent)',
    segment: 'Tier-1 Engineering Services',
    typicalBandLpa: '11–16 LPA',
    whyTheyHireYourStack: 'Dedicated .NET + Cloud + Automation practices; fast interview loops focused on C#/.NET Core, SQL, and practical coding rather than LeetCode Hard.',
    careersUrl: 'https://www.linkedin.com/jobs/search/?keywords=(%22.NET%20Core%22%20OR%20%22C%23%22)%20AND%20(EPAM%20OR%20Nagarro%20OR%20Thoughtworks)&location=India',
  },
  {
    name: 'Remote-First Global SaaS (GitLab, Canonical, Elastic, Grafana, Cloudflare, Remotive)',
    segment: 'Remote APAC / Worldwide',
    typicalBandLpa: '18–35+ LPA equivalent',
    whyTheyHireYourStack: 'Location-independent roles valuing full-stack TypeScript/Python/Go/.NET + strong test automation & system ownership.',
    careersUrl: 'https://www.linkedin.com/jobs/search/?keywords=(Playwright%20OR%20%22.NET%22%20OR%20SDET)%20AND%20Remote&location=India',
  },
];

const MICRO_PREP_PLAN: MicroPrepModule[] = [
  {
    id: 'prep-dotnet',
    round: 'Round 1 · Core Stack (25 min/night)',
    minutesPerNight: 25,
    title: 'C#, .NET Core & EF Core Internals',
    mustKnowTopics: [
      'async/await, Task vs ValueTask, ConfigureAwait, avoiding deadlocks',
      'Dependency Injection lifetimes: Transient vs Scoped vs Singleton (captive dependency trap)',
      'EF Core performance: N+1 queries, AsNoTracking, IQueryable vs IEnumerable, migrations',
      'Middleware pipeline, Model validation, Global exception handling, REST status codes',
    ],
    skipList: 'Skip obsolete .NET Framework WebForms/WCF trivia unless asked.',
  },
  {
    id: 'prep-sql',
    round: 'Round 1/2 · Database (15 min/night)',
    minutesPerNight: 15,
    title: 'SQL Server / Postgres Query & Index Tuning',
    mustKnowTopics: [
      'Clustered vs Non-Clustered indexes, covering indexes, why SELECT * hurts',
      'Window functions: ROW_NUMBER(), RANK(), DENSE_RANK(), CTEs for deduplication/top-N',
      'Transactions, Isolation levels (Read Committed vs Serializable), deadlock prevention',
    ],
    skipList: 'Skip complex DBA server administration.',
  },
  {
    id: 'prep-sysdesign',
    round: 'Round 2 · Practical Design (20 min/night)',
    minutesPerNight: 20,
    title: '12–16 LPA Practical System Design',
    mustKnowTopics: [
      'Caching patterns (Redis Cache-Aside, TTL, invalidation) + DB read replicas',
      'Async queues (RabbitMQ / Hangfire / Worker Services) for emails, PDFs, & retries',
      'Idempotency keys for payments/webhooks, JWT + Refresh token flow, rate limiting',
      'Cursor vs Offset pagination for large tables',
    ],
    skipList: 'Skip Google-scale multi-region consensus (Paxos/Raft) for a 12 LPA switch.',
  },
  {
    id: 'prep-automation',
    round: 'Differentiator · Your Unfair Edge (15 min/night)',
    minutesPerNight: 15,
    title: 'Automation + Full-Stack + AI Story (Pitch)',
    mustKnowTopics: [
      'Pitch yourself as: "Full-Stack .NET Engineer who also owns E2E Playwright automation & CI quality"',
      'Explain 2 real bottlenecks you eliminated (flaky tests fixed, deploy time reduced, manual ops automated)',
      'Use VIRA as proof of end-to-end ownership (APIs, DB, auth, cron workers, Android capture)',
    ],
    skipList: 'Never apologize for doing automation — frame it as reliability + full-stack leverage.',
  },
];

const DOTNET_RE =
  /(?:^|[^a-z0-9])(?:\.net|c#|csharp|asp\.net|ef core|entity framework)(?=$|[^a-z0-9])/i;

const CORE_ROLE_RE =
  /(?:^|[^a-z0-9])(?:\.net|c#|csharp|asp\.net|full[- ]?stack|playwright|selenium|sdet|test automation|qa automation|automation engineer|backend|software engineer|software developer|sde[- ]?[12]?|python|typescript|react)(?=$|[^a-z0-9])/i;

const EXCLUDE_NON_CODING_RE =
  /\b(account executive|sales|recruiter|talent|marketing|legal|finance|product manager|program manager|designer|technical writer|customer support|support engineer|service desk|help ?desk|it support|desktop support|tier [12] support|technician|sysadmin|system administrator|solutions architect|field engineer)\b/i;

const EXCLUDE_SENIOR_RE =
  /\b(lead|tech lead|team lead|principal|staff|director|manager|vp |vice president|head of|architect|5\+ years|6\+ years|7\+ years|8\+ years|10\+ years|intern\b|internship)\b/i;

const SENIOR_TITLE_PENALTY_RE = /\b(senior|sr\.?)\b/i;
const PRESALES_PENALTY_RE = /\b(pre-?sales|post-?sales|customer engineering|solutions consultant)\b/i;

const INDIA_OR_REMOTE_RE =
  /\b(india|bengaluru|bangalore|pune|hyderabad|chennai|gurgaon|gurugram|noida|delhi|mumbai|odisha|bhubaneswar|apac|asia|worldwide|anywhere|remote|global)\b/i;

const NON_INDIA_LOCK_RE =
  /\b(us[- ]only|us[- ]+remote|remote[- ]+us|united states|usa|u\.s\.|north america only|americas only|must reside in the us|work authorization in the us|sf bay area|bay area|canada|latam|emea|uk|united kingdom|ireland|israel|estonia|romania|czech|portugal|netherlands|sweden|norway|denmark|finland|italy|belgium|switzerland|austria|hungary|spain|germany|france|poland|brazil|mexico|europe only)\b/i;

const REMOTE_OTHER_COUNTRY_RE =
  /\bremote\s*[-–,:()\/]\s*(?!india\b|apac\b|asia\b|global\b|worldwide\b|anywhere\b)[a-z]{2,}/i;

export type PostingTimingBucket = 'early_bird_24h' | 'fresh_48h' | 'this_week' | 'older';

export function computePostingTiming(postedAt: string): {
  bucket: PostingTimingBucket;
  label: string;
  isFresh48h: boolean;
  scoreDelta: number;
} {
  const postedMs = Date.parse(postedAt);
  if (!Number.isFinite(postedMs)) {
    return { bucket: 'this_week', label: 'Recent posting', isFresh48h: false, scoreDelta: 0 };
  }
  const hoursOld = Math.max(0, (Date.now() - postedMs) / 3_600_000);
  if (hoursOld <= 24) {
    const h = Math.max(1, Math.round(hoursOld));
    return {
      bucket: 'early_bird_24h',
      label: `Posted ${h}h ago · Early Bird (<24h)`,
      isFresh48h: true,
      scoreDelta: 14,
    };
  }
  if (hoursOld <= 48) {
    const h = Math.round(hoursOld);
    return {
      bucket: 'fresh_48h',
      label: `Posted ${h}h ago · Fresh (<48h)`,
      isFresh48h: true,
      scoreDelta: 10,
    };
  }
  const daysOld = Math.round(hoursOld / 24);
  if (daysOld <= 7) {
    return {
      bucket: 'this_week',
      label: `Posted ${daysOld}d ago · Active window`,
      isFresh48h: false,
      scoreDelta: 4,
    };
  }
  return {
    bucket: 'older',
    label: `Posted ${daysOld}d ago`,
    isFresh48h: false,
    scoreDelta: daysOld > 14 ? -8 : 0,
  };
}

export function analyzeBestStrategy(params: {
  remoteType: CareerJobListing['remoteType'];
  track: JobTrack;
  timingBucket: PostingTimingBucket;
  matchScore: number;
}): string {
  const trackLabel =
    params.track === 'dotnet_fullstack'
      ? '.NET Core + React Full-Stack'
      : params.track === 'automation_sdet'
        ? 'Playwright/Selenium + CI/CD'
        : 'AI/Agentic Python + Backend';

  if (params.timingBucket === 'early_bird_24h' || params.timingBucket === 'fresh_48h') {
    return `Apply Fast (<48h wave): Submit tailored ${trackLabel} PDF immediately and DM 1 recruiter/engineer with your ~80% automation impact.`;
  }
  if (params.remoteType === 'India / Hybrid') {
    return `Referral + ATS Match: Submit tailored ${trackLabel} PDF and message a Bengaluru/India team member before relying on portal queue.`;
  }
  return `Global Remote Pitch: Highlight async end-to-end ownership (${trackLabel}), GitHub/portfolio proof, and India/APAC overlap.`;
}

let initialized: Promise<void> | null = null;
let inflightRefresh: Promise<CareerJobRadarPayload> | null = null;

async function ensureTables(): Promise<void> {
  if (initialized) return initialized;
  initialized = (async () => {
    const db = await getSchedulerDb();
    if (process.env.TURSO_DATABASE_URL) {
      try {
        await Promise.all([
          db.prepare('SELECT id FROM career_job_radar LIMIT 1').get(),
          db.prepare('SELECT key FROM career_job_meta LIMIT 1').get(),
        ]);
        return;
      } catch {
        // fall through to DDL
      }
    }
    await db.exec(`
      CREATE TABLE IF NOT EXISTS career_job_radar (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        company TEXT NOT NULL,
        location TEXT NOT NULL,
        remote_type TEXT NOT NULL,
        track TEXT NOT NULL,
        source TEXT NOT NULL,
        url TEXT NOT NULL,
        posted_at TEXT NOT NULL,
        is_fresh_48h INTEGER NOT NULL DEFAULT 0,
        match_score INTEGER NOT NULL DEFAULT 0,
        matched_skills_json TEXT NOT NULL DEFAULT '[]',
        salary_hint TEXT NOT NULL DEFAULT '',
        why_good_fit TEXT NOT NULL DEFAULT '',
        outreach_dm TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_career_job_score
        ON career_job_radar(match_score DESC, posted_at DESC);

      CREATE TABLE IF NOT EXISTS career_job_meta (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  })();
  return initialized;
}

interface RawJobCandidate {
  title: string;
  company: string;
  location: string;
  source: string;
  url: string;
  postedAt: string;
  description: string;
  salaryHint: string;
}

function classifyAndScoreJob(
  raw: RawJobCandidate,
  resumeText: string,
): CareerJobListing | null {
  const hay = `${raw.title} ${raw.company} ${raw.location} ${raw.description}`;
  if (!CORE_ROLE_RE.test(hay)) return null;
  if (EXCLUDE_SENIOR_RE.test(raw.title)) return null;
  if (EXCLUDE_NON_CODING_RE.test(raw.title)) return null;
  const locAndTitle = `${raw.title} ${raw.location}`;
  const allowOverride = /\b(india|worldwide|anywhere|apac|global)\b/i.test(locAndTitle);
  if ((NON_INDIA_LOCK_RE.test(locAndTitle) || REMOTE_OTHER_COUNTRY_RE.test(locAndTitle)) && !allowOverride) return null;
  if (/\b(us[- ]only|united states only|usa only|work authorization in the us)\b/i.test(hay) && !allowOverride) return null;
  if (!INDIA_OR_REMOTE_RE.test(`${raw.location} ${raw.description}`)) return null;

  const matchedSkills: string[] = [];
  let score = 20;

  const skillRules: Array<[string, RegExp, number]> = [
    ['.NET / C#', DOTNET_RE, 32],
    ['Playwright / Automation', /\b(playwright|selenium|cypress|sdet|test automation|qa automation)\b/i, 28],
    ['Full-Stack / React / Node', /\b(full[- ]?stack|react|typescript|next\.?js|node\.?js|express)\b/i, 16],
    ['SQL / MongoDB / Redis', /\b(sql|postgres|sql server|mssql|mongodb|mysql|redis)\b/i, 12],
    ['Python / AI / Agents', /\b(python|ai|llm|agent|rag|automation)\b/i, 14],
  ];

  for (const [label, re, pts] of skillRules) {
    if (re.test(hay)) {
      matchedSkills.push(label);
      score += pts;
    }
  }

  const isIndia = /\b(india|bengaluru|bangalore|pune|hyderabad|chennai|gurgaon|gurugram|noida|delhi|mumbai|odisha|bhubaneswar)\b/i.test(
    `${raw.location} ${raw.description}`,
  );
  const isApac = /\b(apac|asia)\b/i.test(raw.location);

  // Prefer jobs matching the user's core track, OR India/Remote Software Engineer / SDE ATS listings
  const hasCoreTrack = matchedSkills.some(
    (s) =>
      s === '.NET / C#' ||
      s === 'Playwright / Automation' ||
      s === 'Full-Stack / React / Node' ||
      s === 'Python / AI / Agents',
  );
  const isSoftwareTitle = /\b(python|backend|qa|automation|software engineer|software developer|sde)\b/i.test(raw.title);
  if (!hasCoreTrack && !(isSoftwareTitle && (isIndia || raw.source.includes('ATS')))) return null;

  if (matchedSkills.length === 0 && isSoftwareTitle) {
    matchedSkills.push('Full-Stack / Backend SWE');
    score += 12;
  }

  if (isIndia) score += 18;
  else if (isApac) score += 12;
  else score += 6;

  // Penalize Senior/Pre-sales titles so 2-3 YOE core engineering roles rank first
  const hasMidYoeExplicit = /\b(1[-–]3|2[-–]4|2[-–]5|2\+|3\+)\s*years?\b/i.test(hay);
  if (SENIOR_TITLE_PENALTY_RE.test(raw.title) && !hasMidYoeExplicit) {
    score -= 22;
  }
  if (PRESALES_PENALTY_RE.test(raw.title)) {
    score -= 12;
  }

  // Resume bonus if user uploaded resume
  if (resumeText.trim().length > 50) {
    const resumeLower = resumeText.toLowerCase();
    for (const kw of ['playwright', 'selenium', 'c#', '.net', 'sql', 'mongodb', 'redis', 'react', 'node', 'python', 'api', 'docker', 'guidewire']) {
      if (resumeLower.includes(kw) && hay.toLowerCase().includes(kw)) {
        score += 3;
      }
    }
  }

  const timing = computePostingTiming(raw.postedAt || new Date().toISOString());
  const isFresh48h = timing.isFresh48h;
  score += timing.scoreDelta;

  const track: JobTrack = DOTNET_RE.test(hay)
    ? 'dotnet_fullstack'
    : /\b(playwright|selenium|sdet|qa|test automation)\b/i.test(`${raw.title} ${raw.description}`)
      ? 'automation_sdet'
      : 'backend_ai';

  const remoteType: CareerJobListing['remoteType'] = isIndia
    ? 'India / Hybrid'
    : isApac
      ? 'APAC / Remote'
      : 'Global Remote';

  const clampedScore = Math.min(99, Math.max(30, score));
  const id = crypto.createHash('md5').update(raw.url).digest('hex').slice(0, 12);
  const bestStrategy = analyzeBestStrategy({
    remoteType,
    track,
    timingBucket: timing.bucket,
    matchScore: clampedScore,
  });

  const whyGoodFit =
    track === 'dotnet_fullstack'
      ? `Matches your 2.7 YOE C#/.NET + Full-Stack core${isIndia ? ' in India' : ' (Remote)'}.`
      : track === 'automation_sdet'
        ? `Strong fit for your Playwright/Automation + coding background — fast track to 12–16 LPA.`
        : `Matches your backend/Python/automation skillset (${matchedSkills.slice(0, 3).join(', ') || 'Backend'}).`;

  const outreachDm = `Hi — I saw the ${raw.title} opening at ${raw.company}. I have 2.7 years of production experience in C#/.NET Core, Full-Stack web apps, and Playwright/Python automation, and I can share a quick GitHub/system demo. Open to connecting for a referral or quick chat?`;

  return {
    id,
    title: raw.title.slice(0, 140),
    company: raw.company.slice(0, 80),
    location: (raw.location || remoteType).slice(0, 80),
    remoteType,
    track,
    source: raw.source,
    url: raw.url,
    postedAt: raw.postedAt || new Date().toISOString(),
    isFresh48h,
    postingTiming: timing.label,
    bestStrategy,
    matchScore: clampedScore,
    matchedSkills,
    salaryHint: raw.salaryHint || (isIndia ? 'Target 12+ LPA band' : 'Global Remote'),
    whyGoodFit,
    outreachDm,
  };
}

async function fetchRemotiveJobs(): Promise<RawJobCandidate[]> {
  const urls = [
    'https://remotive.com/api/remote-jobs?category=software-dev&limit=40',
    'https://remotive.com/api/remote-jobs?category=qa&limit=25',
  ];
  const results: RawJobCandidate[] = [];
  await Promise.all(
    urls.map(async (url) => {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
        if (!res.ok) return;
        const data = (await res.json()) as {
          jobs?: Array<{
            title: string;
            company_name: string;
            url: string;
            candidate_required_location?: string;
            salary?: string;
            publication_date?: string;
            description?: string;
            tags?: string[];
          }>;
        };
        for (const j of data.jobs ?? []) {
          results.push({
            title: j.title,
            company: j.company_name,
            location: j.candidate_required_location || 'Remote',
            source: 'Remotive',
            url: j.url,
            postedAt: j.publication_date || new Date().toISOString(),
            description: `${(j.tags ?? []).join(' ')} ${(j.description || '').replace(/<[^>]+>/g, ' ').slice(0, 500)}`,
            salaryHint: j.salary || '',
          });
        }
      } catch {
        // ignore
      }
    }),
  );
  return results;
}

async function fetchJobicyApac(): Promise<RawJobCandidate[]> {
  try {
    const res = await fetch('https://jobicy.com/api/v2/remote-jobs?count=30&geo=apac', {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      jobs?: Array<{
        jobTitle?: string;
        companyName?: string;
        url?: string;
        jobGeo?: string;
        pubDate?: string;
        jobExcerpt?: string;
        annualSalaryMin?: string;
        annualSalaryMax?: string;
      }>;
    };
    return (data.jobs ?? []).flatMap((j) =>
      j.jobTitle && j.url
        ? [
            {
              title: j.jobTitle,
              company: j.companyName || 'Remote Co',
              location: j.jobGeo || 'APAC Remote',
              source: 'Jobicy APAC',
              url: j.url,
              postedAt: j.pubDate || new Date().toISOString(),
              description: (j.jobExcerpt || '').replace(/<[^>]+>/g, ' '),
              salaryHint: j.annualSalaryMin ? `$${j.annualSalaryMin}-${j.annualSalaryMax || ''}` : '',
            },
          ]
        : [],
    );
  } catch {
    return [];
  }
}

async function fetchHimalayasJobs(): Promise<RawJobCandidate[]> {
  try {
    const res = await fetch('https://himalayas.app/jobs/api?limit=35', {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      jobs?: Array<{
        title?: string;
        companyName?: string;
        applicationLink?: string;
        guid?: string;
        locationRestrictions?: string[];
        pubDate?: number;
        excerpt?: string;
        minSalary?: number;
        maxSalary?: number;
      }>;
    };
    return (data.jobs ?? []).flatMap((j) => {
      const url = j.applicationLink || j.guid;
      if (!j.title || !url) return [];
      const locs = j.locationRestrictions?.length ? j.locationRestrictions.join(', ') : 'Worldwide Remote';
      return [
        {
          title: j.title,
          company: j.companyName || 'Remote Co',
          location: locs,
          source: 'Himalayas',
          url,
          postedAt: j.pubDate ? new Date(j.pubDate * 1000).toISOString() : new Date().toISOString(),
          description: j.excerpt || '',
          salaryHint: j.minSalary ? `$${j.minSalary.toLocaleString('en-US')}+` : '',
        },
      ];
    });
  } catch {
    return [];
  }
}

async function fetchRemoteOkJobs(): Promise<RawJobCandidate[]> {
  try {
    const res = await fetch('https://remoteok.com/api', {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const raw = (await res.json()) as Array<{
      position?: string;
      company?: string;
      location?: string;
      url?: string;
      date?: string;
      tags?: string[];
      description?: string;
      salary_min?: number;
    }>;
    return raw.slice(1, 45).flatMap((j) =>
      j.position && j.url
        ? [
            {
              title: j.position,
              company: j.company || 'RemoteOK',
              location: j.location || 'Worldwide Remote',
              source: 'RemoteOK',
              url: j.url,
              postedAt: j.date || new Date().toISOString(),
              description: `${(j.tags ?? []).join(' ')} ${(j.description || '').replace(/<[^>]+>/g, ' ').slice(0, 400)}`,
              salaryHint: j.salary_min ? `$${j.salary_min.toLocaleString('en-US')}+` : '',
            },
          ]
        : [],
    );
  } catch {
    return [];
  }
}

async function fetchWwrProgramming(): Promise<RawJobCandidate[]> {
  try {
    const res = await fetch('https://weworkremotely.com/categories/remote-programming-jobs.rss', {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    return parseFeedXml(xml, 20).map((item) => {
      const [companyPart, ...rest] = item.title.split(':');
      return {
        title: rest.length ? rest.join(':').trim() : item.title,
        company: rest.length ? companyPart.trim() : 'WeWorkRemotely',
        location: 'Remote / Worldwide',
        source: 'WeWorkRemotely',
        url: item.url,
        postedAt: item.pubDate || new Date().toISOString(),
        description: item.description.slice(0, 400),
        salaryHint: '',
      };
    });
  } catch {
    return [];
  }
}

async function fetchDirectAtsBoards(): Promise<RawJobCandidate[]> {
  const ghBoards = [
    { slug: 'groww', company: 'Groww (India)' },
    { slug: 'rubrik', company: 'Rubrik' },
    { slug: 'twilio', company: 'Twilio' },
    { slug: 'samsara', company: 'Samsara' },
    { slug: 'coinbase', company: 'Coinbase' },
    { slug: 'airbnb', company: 'Airbnb' },
    { slug: 'cockroachlabs', company: 'Cockroach Labs' },
    { slug: 'gitlab', company: 'GitLab' },
    { slug: 'stripe', company: 'Stripe' },
    { slug: 'cloudflare', company: 'Cloudflare' },
    { slug: 'databricks', company: 'Databricks' },
    { slug: 'mongodb', company: 'MongoDB' },
    { slug: 'elastic', company: 'Elastic' },
    { slug: 'grafanalabs', company: 'Grafana Labs' },
    { slug: 'canonical', company: 'Canonical' },
  ];

  const leverBoards = [
    { slug: 'cred', company: 'CRED (India)' },
    { slug: 'meesho', company: 'Meesho (India)' },
    { slug: 'paytm', company: 'Paytm (India)' },
  ];

  const ashbyBoards = [
    { slug: 'posthog', company: 'PostHog' },
    { slug: 'replit', company: 'Replit' },
    { slug: 'openai', company: 'OpenAI' },
  ];

  const results: RawJobCandidate[] = [];

  await Promise.all([
    ...ghBoards.map(async ({ slug, company }) => {
      try {
        const res = await fetch(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`, {
          signal: AbortSignal.timeout(5500),
        });
        if (!res.ok) return;
        const json = (await res.json()) as {
          jobs?: Array<{
            title: string;
            absolute_url: string;
            updated_at?: string;
            location?: { name?: string };
          }>;
        };
        for (const j of json.jobs ?? []) {
          const loc = j.location?.name || '';
          if (!INDIA_OR_REMOTE_RE.test(`${j.title} ${loc}`)) continue;
          if (!CORE_ROLE_RE.test(j.title)) continue;
          results.push({
            title: j.title,
            company,
            location: loc || 'India / Remote',
            source: 'Greenhouse ATS',
            url: j.absolute_url,
            postedAt: j.updated_at || new Date().toISOString(),
            description: `${company} direct ATS role in ${loc}`,
            salaryHint: 'Product / GCC Tier',
          });
        }
      } catch {
        // ignore partial ATS error
      }
    }),
    ...leverBoards.map(async ({ slug, company }) => {
      try {
        const res = await fetch(`https://api.lever.co/v0/postings/${slug}?mode=json`, {
          signal: AbortSignal.timeout(5500),
        });
        if (!res.ok) return;
        const jobs = (await res.json()) as Array<{
          text?: string;
          hostedUrl?: string;
          createdAt?: number;
          descriptionPlain?: string;
          categories?: { location?: string; team?: string };
        }>;
        for (const j of jobs) {
          if (!j.text || !j.hostedUrl || !CORE_ROLE_RE.test(j.text)) continue;
          results.push({
            title: j.text,
            company,
            location: j.categories?.location || 'Bengaluru, India',
            source: 'Lever ATS',
            url: j.hostedUrl,
            postedAt: j.createdAt ? new Date(j.createdAt).toISOString() : new Date().toISOString(),
            description: `${company} ${j.categories?.team || 'Engineering'} ${(j.descriptionPlain || '').slice(0, 400)}`,
            salaryHint: '14–25+ LPA Tier',
          });
        }
      } catch {
        // ignore partial ATS error
      }
    }),
    ...ashbyBoards.map(async ({ slug, company }) => {
      try {
        const res = await fetch(`https://api.ashbyhq.com/posting-api/job-board/${slug}`, {
          signal: AbortSignal.timeout(5500),
        });
        if (!res.ok) return;
        const json = (await res.json()) as {
          jobs?: Array<{
            title?: string;
            jobUrl?: string;
            publishedAt?: string;
            location?: string;
            isRemote?: boolean;
          }>;
        };
        for (const j of json.jobs ?? []) {
          if (!j.title || !j.jobUrl || !CORE_ROLE_RE.test(j.title)) continue;
          const loc = j.location || (j.isRemote ? 'Remote' : '');
          if (!INDIA_OR_REMOTE_RE.test(`${j.title} ${loc}`)) continue;
          results.push({
            title: j.title,
            company,
            location: loc || 'Remote',
            source: 'Ashby ATS',
            url: j.jobUrl,
            postedAt: j.publishedAt || new Date().toISOString(),
            description: `${company} engineering role (${loc})`,
            salaryHint: 'Global Remote / Startup',
          });
        }
      } catch {
        // ignore partial ATS error
      }
    }),
  ]);

  return results;
}

export async function refreshCareerJobRadar(): Promise<CareerJobRadarPayload> {
  if (inflightRefresh) return inflightRefresh;
  inflightRefresh = (async () => {
    await ensureTables();
    const db = await getSchedulerDb();

    const [profile, remotive, jobicy, himalayas, remoteOk, wwr, ats] = await Promise.all([
      getViraProfile().catch(() => null),
      fetchRemotiveJobs(),
      fetchJobicyApac(),
      fetchHimalayasJobs(),
      fetchRemoteOkJobs(),
      fetchWwrProgramming(),
      fetchDirectAtsBoards(),
    ]);

    const rawAll = [...ats, ...jobicy, ...remotive, ...himalayas, ...remoteOk, ...wwr];
    const resumeText = profile?.resumeText ?? '';

    const dedup = new Map<string, CareerJobListing>();
    for (const raw of rawAll) {
      const scored = classifyAndScoreJob(raw, resumeText);
      if (!scored) continue;
      const prev = dedup.get(scored.id);
      if (!prev || scored.matchScore > prev.matchScore) {
        dedup.set(scored.id, scored);
      }
    }

    const topJobs = [...dedup.values()]
      .sort((a, b) => b.matchScore - a.matchScore || b.postedAt.localeCompare(a.postedAt))
      .slice(0, 65);

    const activeSources = new Set(topJobs.map((j) => j.source));
    const now = new Date().toISOString();

    const writeTx = db.transaction(async (tx) => {
      await tx.prepare('DELETE FROM career_job_radar').run();
      const stmt = tx.prepare(`
        INSERT INTO career_job_radar (
          id, title, company, location, remote_type, track, source, url, posted_at,
          is_fresh_48h, match_score, matched_skills_json, salary_hint, why_good_fit, outreach_dm, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const job of topJobs) {
        await stmt.run(
          job.id,
          job.title,
          job.company,
          job.location,
          job.remoteType,
          job.track,
          job.source,
          job.url,
          job.postedAt,
          job.isFresh48h ? 1 : 0,
          job.matchScore,
          JSON.stringify(job.matchedSkills),
          job.salaryHint,
          job.whyGoodFit,
          job.outreachDm,
          now,
        );
      }
      await tx
        .prepare(`
          INSERT INTO career_job_meta (key, value_json, updated_at)
          VALUES ('sync_status', ?, ?)
          ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
        `)
        .run(JSON.stringify({ lastSyncedAt: now, sourceCount: activeSources.size }), now);
    });

    await writeTx();
    return getCareerJobRadar(false);
  })().finally(() => {
    inflightRefresh = null;
  });
  return inflightRefresh;
}

export async function isCareerJobRadarStale(maxAgeHours = JOB_STALE_HOURS): Promise<boolean> {
  await ensureTables();
  const db = await getSchedulerDb();
  const row = await db
    .prepare("SELECT value_json, updated_at FROM career_job_meta WHERE key = 'sync_status'")
    .get<{ value_json: string; updated_at: string }>()
    .catch(() => undefined);
  if (!row) return true;
  let lastSyncedAt = row.updated_at;
  try {
    const parsed = JSON.parse(row.value_json) as { lastSyncedAt?: string };
    if (parsed.lastSyncedAt) lastSyncedAt = parsed.lastSyncedAt;
  } catch {
    // ignore
  }
  const ageMs = Date.now() - new Date(lastSyncedAt).getTime();
  return !Number.isFinite(ageMs) || ageMs >= maxAgeHours * 3_600_000;
}

export async function getCareerJobRadar(autoFetchIfStale = false): Promise<CareerJobRadarPayload> {
  await ensureTables();
  const db = await getSchedulerDb();
  const [rows, metaRow, profile] = await Promise.all([
    db
      .prepare('SELECT * FROM career_job_radar ORDER BY match_score DESC, posted_at DESC')
      .all<Record<string, unknown>>(),
    db
      .prepare("SELECT value_json, updated_at FROM career_job_meta WHERE key = 'sync_status'")
      .get<{ value_json: string; updated_at: string }>()
      .catch(() => undefined),
    getViraProfile().catch(() => null),
  ]);

  let lastSyncedAt: string | null = metaRow?.updated_at ?? null;
  let sourceCount = 0;
  if (metaRow?.value_json) {
    try {
      const parsed = JSON.parse(metaRow.value_json) as { lastSyncedAt?: string; sourceCount?: number };
      lastSyncedAt = parsed.lastSyncedAt ?? lastSyncedAt;
      sourceCount = parsed.sourceCount ?? 0;
    } catch {
      // ignore
    }
  }

  const ageHours = lastSyncedAt ? (Date.now() - new Date(lastSyncedAt).getTime()) / 3_600_000 : Infinity;
  const stale = rows.length === 0 || ageHours >= JOB_STALE_HOURS;

  if (autoFetchIfStale && stale) {
    return refreshCareerJobRadar();
  }

  const jobs: CareerJobListing[] = rows.map((r) => {
    let matchedSkills: string[] = [];
    try {
      matchedSkills = JSON.parse(String(r.matched_skills_json || '[]')) as string[];
    } catch {
      matchedSkills = [];
    }
    const postedAt = String(r.posted_at);
    const remoteType = String(r.remote_type) as CareerJobListing['remoteType'];
    const track = String(r.track) as JobTrack;
    const matchScore = Number(r.match_score);
    const timing = computePostingTiming(postedAt);
    return {
      id: String(r.id),
      title: String(r.title),
      company: String(r.company),
      location: String(r.location),
      remoteType,
      track,
      source: String(r.source),
      url: String(r.url),
      postedAt,
      isFresh48h: timing.isFresh48h || Number(r.is_fresh_48h) === 1,
      postingTiming: timing.label,
      bestStrategy: analyzeBestStrategy({
        remoteType,
        track,
        timingBucket: timing.bucket,
        matchScore,
      }),
      matchScore,
      matchedSkills,
      salaryHint: String(r.salary_hint ?? ''),
      whyGoodFit: String(r.why_good_fit ?? ''),
      outreachDm: String(r.outreach_dm ?? ''),
    };
  });

  return {
    jobs,
    lastSyncedAt,
    stale,
    sourceCount: sourceCount || new Set(jobs.map((j) => j.source)).size,
    targetCompanies: TARGET_COMPANIES,
    prepPlan: MICRO_PREP_PLAN,
    resumeUploaded: Boolean(profile?.resumeText && profile.resumeText.trim().length > 50),
  };
}
