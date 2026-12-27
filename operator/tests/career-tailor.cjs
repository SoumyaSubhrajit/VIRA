// Isolated SQLite + mocked network test for Hybrid Resume Tailoring, ATS PDF export, DB packet history, and 20-company batch digest.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
process.env.SCHEDULER_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vira-career-tailor-test-')), 'test.sqlite');
delete process.env.TURSO_DATABASE_URL;
process.env.RESEND_API_KEY = 're_test_mock_key';
process.env.VIRA_USER_EMAIL = 'soumyasubhrajit@gmail.com';
delete process.env.OPENAI_API_KEY;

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

const tailor = require('../lib/career/tailor.ts');
const linkedin = require('../lib/career/linkedin.ts');
const resumeCore = require('../lib/career/resumeCore.ts');
const resumePdf = require('../lib/career/resumePdf.ts');
const plannerDb = require('../lib/planner/db.ts');
const jobRadar = require('../lib/career/jobRadar.ts');

function mockResponse(body, status = 200) {
  const textBody = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
    text: async () => textBody,
    headers: new Headers({ 'content-type': 'application/json' }),
  };
}

async function main() {
  const originalFetch = global.fetch;
  const capturedEmails = [];
  const nowIso = new Date().toISOString();

  // Mock 22 distinct jobs across Remotive + Greenhouse for 20-packet batch test, plus JSON-LD JD & Resend
  const mockRemotiveJobs = Array.from({ length: 22 }, (_, idx) => ({
    title: idx % 2 === 0 ? `Full-Stack .NET + Playwright Engineer #${idx + 1}` : `AI Automation & Python SDET #${idx + 1}`,
    company_name: `Company_${String(idx + 1).padStart(2, '0')}`,
    url: `https://jobs.example/role-${idx + 1}`,
    candidate_required_location: 'India / Remote',
    publication_date: nowIso,
    description: 'Looking for C# .NET Core Python Playwright React Redis MongoDB RESTful APIs.',
    tags: ['dotnet', 'playwright', 'python'],
  }));

  global.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('api.resend.com/emails')) {
      const payload = JSON.parse(String(init?.body || '{}'));
      capturedEmails.push(payload);
      return mockResponse({ id: 'mock-email-id-1' });
    }
    if (u.includes('api.openai.com/v1/chat/completions')) {
      return mockResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                headline: 'Full-Stack .NET & AI Automation Engineer | C#, Playwright, Python',
                summary: 'Full-Stack & AI Automation Engineer with 2+ years delivering C# / ASP.NET Core APIs, React dashboards, and Playwright CI/CD frameworks at Advance Tech.',
                leadBullets: resumeCore.VERIFIED_RESUME.experiences[0].bullets,
                assocBullets: resumeCore.VERIFIED_RESUME.experiences[1].bullets,
                qa: [
                  { question: 'Why fit?', answer: '2+ years shipping C#/.NET Core and Playwright automation at Advance Tech.' },
                  { question: 'Key impact?', answer: 'Cut manual QA verification workload by ~80% via Python diff automation.' },
                ],
                outreachDm: 'Hi - interested in the .NET + Playwright role. Built enterprise APIs + Playwright CI at Advance Tech.',
              }),
            },
          },
        ],
      });
    }
    if (u === 'https://jobs.example/custom-jd') {
      return mockResponse(
        `<html><head><script type="application/ld+json">${JSON.stringify({
          '@type': 'JobPosting',
          title: 'Full-Stack .NET Developer',
          hiringOrganization: { name: 'Aon India' },
          description: 'Need C# .NET Core React MongoDB Playwright Docker and Kubernetes.',
        })}</script></head><body>Apply now</body></html>`,
      );
    }
    if (u.includes('remotive.com')) {
      return mockResponse({ jobs: mockRemotiveJobs });
    }
    if (u.includes('boards-api.greenhouse.io') || u.includes('api.lever.co') || u.includes('api.ashbyhq.com')) {
      return mockResponse({ jobs: [] });
    }
    if (u.includes('jobicy.com') || u.includes('himalayas.app')) return mockResponse({ jobs: [] });
    if (u.includes('remoteok.com')) return mockResponse([{}]);
    if (u.includes('weworkremotely.com')) return mockResponse('<rss><channel></channel></rss>');
    return mockResponse({}, 404);
  };

  try {
    // 1. Canonical resume sanity
    const canonical = resumeCore.renderCanonicalResumeText();
    assert.ok(canonical.includes('SOUMYA SUBHRAJIT BAG'));
    assert.ok(canonical.includes('Advance Tech'));

    // 2. Test URL JSON-LD extraction + AI tailoring + gap honesty (Kubernetes flagged missing)
    process.env.OPENAI_API_KEY = 'sk-mock-test-key';
    const packet1 = await tailor.tailorResumeForJob({
      url: 'https://jobs.example/custom-jd',
      allowAi: true,
    });
    assert.equal(packet1.company, 'Aon India');
    assert.equal(packet1.role, 'Full-Stack .NET Developer');
    assert.equal(packet1.usedAi, true);
    assert.ok(packet1.matchedKeywords.includes('C#') && packet1.matchedKeywords.includes('Playwright'));
    assert.ok(packet1.missingKeywords.includes('Kubernetes'), 'Must report Kubernetes honestly as missing gap');
    assert.equal(packet1.status, 'ready_to_submit');

    // Re-tailoring same URL must upsert cleanly without duplicating job_applications
    const packet1Again = await tailor.tailorResumeForJob({
      url: 'https://jobs.example/custom-jd',
      allowAi: false,
    });
    assert.equal(packet1Again.id, packet1.id);
    const appsBefore = await plannerDb.listJobApplications();
    assert.equal(appsBefore.length, 1);
    assert.equal(appsBefore[0].status, 'target');

    // Updating status syncs linked job_application to applied
    const appliedPkt = await tailor.updateTailoredPacketStatus(packet1.id, 'applied');
    assert.equal(appliedPkt.status, 'applied');
    const appsAfter = await plannerDb.listJobApplications();
    assert.equal(appsAfter[0].status, 'applied');

    // 3. Generate real ATS PDF binary with WinAnsi-safe sanitization
    const pdfBytes = await resumePdf.generateTailoredResumePdf({
      company: packet1.company,
      role: packet1.role,
      track: packet1.track,
      headline: `${packet1.tailoredHeadline} – WinAnsi — Safe • Check`,
      summary: packet1.tailoredSummary,
      skillCategories: packet1.tailoredSkills,
      leadBullets: packet1.leadBullets,
      assocBullets: packet1.assocBullets,
    });
    const pdfHeader = Buffer.from(pdfBytes).subarray(0, 8).toString('latin1');
    assert.ok(pdfHeader.startsWith('%PDF-1.'), `Expected valid PDF header, got ${pdfHeader}`);
    assert.ok(pdfBytes.length > 1500, 'Expected substantial PDF bytes');

    // 4. Refresh mocked radar & test 20-distinct-company batch prepare + DB history + email digest
    await jobRadar.refreshCareerJobRadar();
    const batch = await tailor.prepareBatchPacketsAndEmail({ limit: 20, sendEmail: true, allowAi: true });
    assert.equal(batch.preparedCount, 20);
    assert.equal(batch.distinctCompanies, 20);
    assert.equal(batch.emailResult?.sent, true);
    assert.equal(capturedEmails.length, 1);
    assert.ok(capturedEmails[0].subject.includes('20 Tailored Job Packets'));
    assert.ok(capturedEmails[0].html.includes('Company_01') && capturedEmails[0].html.includes('Company_20'));

    const historyPackets = await tailor.listTailoredPackets(50);
    const historyApps = await plannerDb.listJobApplications();
    assert.equal(historyPackets.length, 21); // Aon India + 20 batch packets
    assert.equal(historyApps.length, 21);

    // 5. Verify LinkedIn company targeting links, <=298 char note, checklist & milestones
    const li = linkedin.buildLinkedInTargets({
      company: 'Groww (India)',
      role: 'SDET - Automation Engineer (Playwright)',
      track: 'automation_sdet',
      location: 'Bengaluru, India',
    });
    assert.equal(li.companyQuery, 'Groww');
    assert.ok(li.hiringManagersUrl.includes('linkedin.com/search/results/people'));
    assert.ok(li.recruitersAndPeersUrl.includes('Technical%20Recruiter'));
    assert.ok(li.connectionNote.length <= 298, `Note too long: ${li.connectionNote.length}`);
    assert.ok(capturedEmails[0].html.includes('LinkedIn Managers'), 'Email must include LinkedIn Manager links');

    await tailor.markLinkedInRequested(packet1.id, true);
    const summary = await tailor.getCareerDailyChecklistAndMilestones();
    assert.equal(summary.appsToday, 1);
    assert.equal(summary.linkedinToday, 1);
    assert.equal(summary.submittedTotal, 1);
    assert.equal(summary.milestones.length, 4);

    // 6. Verify 08:30 IST automated daily career digest cron + same-day dedupe
    const beforeWindow = new Date('2026-12-27T02:50:00.000Z'); // 08:20 AM IST
    const earlyRun = await tailor.dispatchDailyCareerDigestCron(beforeWindow, { allowAi: false, limit: 20 });
    assert.equal(earlyRun.skipped, true);
    assert.equal(earlyRun.reason, 'before_0830_ist');

    const activeWindow = new Date('2026-12-27T03:05:00.000Z'); // 08:35 AM IST
    const liveRun = await tailor.dispatchDailyCareerDigestCron(activeWindow, { allowAi: false, limit: 20 });
    assert.equal(liveRun.skipped, false);
    assert.equal(liveRun.preparedCount, 20);
    assert.equal(liveRun.emailSent, true);
    assert.equal(capturedEmails.length, 2);

    const dupRun = await tailor.dispatchDailyCareerDigestCron(activeWindow, { allowAi: false, limit: 20 });
    assert.equal(dupRun.skipped, true);
    assert.equal(dupRun.reason, 'already_sent_today');
    assert.equal(capturedEmails.length, 2);

    console.log('PASS: Hybrid AI tailoring, WinAnsi PDF, 20-company DB history, LinkedIn targets/notes, daily checklist & milestones, and 08:30 IST auto-digest verified.');
  } finally {
    global.fetch = originalFetch;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
