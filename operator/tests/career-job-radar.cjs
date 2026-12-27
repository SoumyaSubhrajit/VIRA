// Isolated SQLite + mocked fetch test for 12+ LPA Career Job Radar.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
process.env.SCHEDULER_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vira-career-radar-test-')), 'test.sqlite');
delete process.env.TURSO_DATABASE_URL;

const resolve = Module._resolveFilename;
Module._resolveFilename = function (name, ...args) {
  return resolve.call(this, name.startsWith('@/') ? path.join(root, name.slice(2)) : name, ...args);
};
require.extensions['.ts'] = (mod, file) =>
  mod._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText,
    file,
  );

const jobRadar = require('../lib/career/jobRadar.ts');

function mockResponse(body, status = 200) {
  const textBody = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
    text: async () => textBody,
  };
}

async function main() {
  const originalFetch = global.fetch;
  const nowIso = new Date().toISOString();

  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('remotive.com')) {
      return mockResponse({
        jobs: [
          {
            title: 'Full-Stack .NET + Playwright Engineer',
            company_name: 'InsurFlow',
            url: 'https://remotive.example/dotnet-1',
            candidate_required_location: 'India / Remote',
            publication_date: nowIso,
            description: 'C# .NET Core SQL Server Playwright React',
            salary: '$45k',
            tags: ['dotnet', 'playwright'],
          },
          {
            title: 'Principal Architect (10+ years)',
            company_name: 'MegaCorp',
            url: 'https://remotive.example/skip-senior',
            candidate_required_location: 'Remote',
            publication_date: nowIso,
            description: 'C# .NET',
          },
          {
            title: 'Senior .NET Developer',
            company_name: 'USOnlyCo',
            url: 'https://remotive.example/skip-us',
            candidate_required_location: 'United States Only',
            publication_date: nowIso,
            description: 'Work authorization in the US required. C# .NET',
          },
          {
            title: 'Software Engineer (Remote - US)',
            company_name: 'TwilioUS',
            url: 'https://remotive.example/skip-remote-us',
            candidate_required_location: 'Remote - US',
            publication_date: nowIso,
            description: 'Python React Remote',
          },
          {
            title: 'Backend Engineer',
            company_name: 'IsraelRemoteCo',
            url: 'https://remotive.example/skip-israel',
            candidate_required_location: 'Remote, Israel',
            publication_date: nowIso,
            description: 'Node.js Python',
          },
          {
            title: 'Software Engineer',
            company_name: 'EstoniaRemoteCo',
            url: 'https://remotive.example/skip-estonia',
            candidate_required_location: 'Remote - Estonia',
            publication_date: nowIso,
            description: 'Python React.js',
          },
          {
            title: 'Service Desk Technician Tier 1',
            company_name: 'HelpdeskCo',
            url: 'https://remotive.example/skip-servicedesk',
            candidate_required_location: 'Singapore',
            publication_date: nowIso,
            description: 'IT support automation AI React workflow',
          },
          {
            title: 'Full-Stack Developer',
            company_name: 'GlobalRemoteCo',
            url: 'https://remotive.example/keep-worldwide',
            candidate_required_location: 'Worldwide',
            publication_date: nowIso,
            description: 'Python React.js Node.js AI',
          },
        ],
      });
    }
    if (u.includes('boards-api.greenhouse.io/v1/boards/groww')) {
      return mockResponse({
        jobs: [
          {
            title: 'SDET - Automation Engineer (Playwright)',
            absolute_url: 'https://groww.example/sdet-1',
            updated_at: nowIso,
            location: { name: 'Bengaluru, India' },
          },
        ],
      });
    }
    if (u.includes('jobicy.com')) return mockResponse({ jobs: [] });
    if (u.includes('himalayas.app')) return mockResponse({ jobs: [] });
    if (u.includes('remoteok.com')) return mockResponse([{}]);
    if (u.includes('weworkremotely.com')) return mockResponse('<rss><channel></channel></rss>');
    return mockResponse({ jobs: [] }, 404);
  };

  try {
    assert.equal(await jobRadar.isCareerJobRadarStale(4), true);
    const payload = await jobRadar.refreshCareerJobRadar();

    assert.equal(payload.jobs.length, 3, `Expected 3 valid jobs (India + Worldwide kept; US/Israel/senior filtered), got ${payload.jobs.length}`);
    assert.equal(payload.jobs[0].company, 'InsurFlow');
    assert.equal(payload.jobs[0].track, 'dotnet_fullstack');
    assert.equal(payload.jobs[0].isFresh48h, true);
    assert.ok(payload.jobs[0].postingTiming.includes('Early Bird'), 'Expected posting timing label');
    assert.ok(payload.jobs[0].bestStrategy.includes('Apply Fast'), 'Expected strategy analysis');
    assert.ok(payload.jobs[0].matchScore >= 85, `Expected high score, got ${payload.jobs[0].matchScore}`);
    assert.ok(payload.jobs[0].outreachDm.includes('2.7 years'), 'Expected tailored outreach DM');

    const sdetJob = payload.jobs.find((j) => j.company === 'Groww (India)');
    assert.ok(sdetJob && sdetJob.remoteType === 'India / Hybrid');

    const globalJob = payload.jobs.find((j) => j.company === 'GlobalRemoteCo');
    assert.ok(globalJob && globalJob.remoteType === 'Global Remote');

    assert.equal(await jobRadar.isCareerJobRadarStale(4), false);

    const cached = await jobRadar.getCareerJobRadar(false);
    assert.equal(cached.jobs.length, 3);
    assert.ok(cached.jobs[0].postingTiming && cached.jobs[0].bestStrategy);
    assert.equal(cached.prepPlan.length, 4);
    assert.equal(cached.targetCompanies.length, 4);

    console.log('PASS: 12+ LPA Career Job Radar filtering, scoring, DM generation, India/Remote tagging, timing & strategy, and cache verified.');
  } finally {
    global.fetch = originalFetch;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
