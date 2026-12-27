import type { JobTrack } from './jobRadar';

export interface LinkedInTargetLinks {
  companyQuery: string;
  hiringManagersUrl: string;
  recruitersAndPeersUrl: string;
  connectionNote: string;
}

export interface VerifiedSearchShortcut {
  label: string;
  source: string;
  note: string;
  url: string;
}

export const VERIFIED_SEARCH_SHORTCUTS: VerifiedSearchShortcut[] = [
  {
    label: 'Naukri: .NET Core + Playwright (Fresh 24h)',
    source: 'Naukri',
    note: 'Best source for 12-18 LPA Indian GCC & insurance .NET roles',
    url: 'https://www.naukri.com/dotnet-core-playwright-jobs?k=.net%20core%2C%20playwright%2C%20c%23&experience=3&jobAge=1',
  },
  {
    label: 'LinkedIn: .NET / SDET / AI India (Last 24h)',
    source: 'LinkedIn',
    note: 'Copy JD into Paste box below for instant tailored PDF',
    url: 'https://www.linkedin.com/jobs/search/?keywords=(%22.NET%20Core%22%20OR%20%22Playwright%22%20OR%20%22SDET%22%20OR%20%22AI%20Automation%22)&location=India&f_TPR=r86400&f_E=2%2C3',
  },
  {
    label: 'Instahyre: High-Intent Bengaluru Backend / Full-Stack',
    source: 'Instahyre',
    note: 'Direct recruiter screen without high-volume spam',
    url: 'https://www.instahyre.com/search-jobs/',
  },
];

export function cleanCompanyForSearch(company: string): string {
  return String(company ?? '')
    .replace(/\((?:india|remote|apac|global|us|uk)\)/gi, '')
    .replace(/,?\s*\b(?:inc\.?|llc|ltd\.?|pvt\.?|technologies|international)\b\.?/gi, '')
    .replace(/\s+/g, ' ')
    .trim() || 'Target';
}

function truncateNote(text: string, maxLen = 298): string {
  if (text.length <= maxLen) return text;
  const slice = text.slice(0, maxLen - 3);
  const lastSpace = slice.lastIndexOf(' ');
  return `${(lastSpace > 180 ? slice.slice(0, lastSpace) : slice).trim()}...`;
}

export function buildLinkedInTargets(params: {
  company: string;
  role: string;
  track: JobTrack;
  location?: string;
}): LinkedInTargetLinks {
  const companyQuery = cleanCompanyForSearch(params.company);
  const isIndia = /\b(india|bengaluru|bangalore|pune|hyderabad|chennai|gurgaon|gurugram|noida|delhi|mumbai)\b/i.test(
    `${params.company} ${params.location ?? ''}`,
  );
  const geoSuffix = isIndia ? ' India' : '';

  const managerQuery = `"${companyQuery}" ("Engineering Manager" OR "QA Manager" OR "Tech Lead")${geoSuffix}`;
  const peerQuery = `"${companyQuery}" ("Technical Recruiter" OR "Talent Acquisition" OR "Software Engineer")${geoSuffix}`;

  const stackPhrase =
    params.track === 'dotnet_fullstack'
      ? 'C#/.NET Core, React & Playwright'
      : params.track === 'automation_sdet'
        ? 'Playwright/Selenium CI/CD & .NET/Python'
        : 'AI/Agentic Python, Node & .NET Core';

  const shortRole = params.role.split('|')[0].trim().slice(0, 48);
  const rawNote = `Hi - applied for ${shortRole} at ${companyQuery}. I have 2+ yrs building ${stackPhrase} at Advance Tech (cut manual ops ~80%). Would appreciate connecting or a quick referral look!`;

  return {
    companyQuery,
    hiringManagersUrl: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(managerQuery)}&origin=GLOBAL_SEARCH_HEADER`,
    recruitersAndPeersUrl: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(peerQuery)}&origin=GLOBAL_SEARCH_HEADER`,
    connectionNote: truncateNote(rawNote, 298),
  };
}
