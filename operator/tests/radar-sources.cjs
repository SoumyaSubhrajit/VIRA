// Isolated SQLite + mocked fetch test for multi-country Global Startup & Tech Radar.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
process.env.SCHEDULER_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vira-radar-test-')), 'test.sqlite');
delete process.env.TURSO_DATABASE_URL;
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

const { parseFeedXml } = require('../lib/radar/sources.ts');
const radar = require('../lib/radar/techRadar.ts');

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
  // 1. Verify RSS 2.0 & Atom XML parsing
  const rssItems = parseFeedXml(`
    <rss version="2.0"><channel>
      <item>
        <title><![CDATA[Startup &amp; AI &quot;Test&quot;]]></title>
        <link>https://example.com/rss-1</link>
        <description>&lt;p&gt;Berlin B2B fintech launch&lt;/p&gt;</description>
        <pubDate>Wed, 09 Dec 2026 10:00:00 GMT</pubDate>
      </item>
    </channel></rss>
  `);
  assert.equal(rssItems.length, 1);
  assert.equal(rssItems[0].title, 'Startup & AI "Test"');
  assert.equal(rssItems[0].description, 'Berlin B2B fintech launch');

  const atomItems = parseFeedXml(`
    <feed xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <title>Product Hunt Launch</title>
        <link rel="alternate" href="https://example.com/atom-1" />
        <summary>Agent workflow builder</summary>
      </entry>
    </feed>
  `);
  assert.equal(atomItems.length, 1);
  assert.equal(atomItems[0].url, 'https://example.com/atom-1');

  // 2. Mock external endpoints so tests are deterministic and offline-safe
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('hacker-news.firebaseio.com/v0/topstories')) return mockResponse([101]);
    if (u.includes('hacker-news.firebaseio.com/v0/showstories')) return mockResponse([102]);
    if (u.includes('hacker-news.firebaseio.com/v0/item/101')) {
      return mockResponse({ id: 101, title: 'Rust compiler speedups', url: 'https://hn.example/101', score: 250 });
    }
    if (u.includes('hacker-news.firebaseio.com/v0/item/102')) {
      return mockResponse({ id: 102, title: 'Show HN: AI invoice agent', url: 'https://hn.example/102', score: 120 });
    }
    if (u.includes('yc-oss.github.io/api/meta.json')) {
      return mockResponse({
        batches: {
          'winter-2027': { name: 'Winter 2027', count: 10, api: 'https://yc-oss.github.io/api/batches/winter-2027.json' },
        },
      });
    }
    if (u.includes('yc-oss.github.io/api/batches/winter-2027.json')) {
      return mockResponse([
        { name: 'Rote', one_liner: 'AI claims ops for auto body shops', url: 'https://ycombinator.com/companies/rote', industries: ['B2B', 'Insurance'], batch: 'W27' },
        { name: 'PayLedger', one_liner: 'Automated B2B treasury and invoice reconciliation', url: 'https://ycombinator.com/companies/payledger', industries: ['Fintech'], batch: 'W27' },
      ]);
    }
    if (u.includes('api.rss2json.com')) {
      return mockResponse({
        status: 'ok',
        items: [{ title: 'How we hit $5k MRR in B2B SaaS', link: 'https://reddit.example/saas-1', description: 'Founder notes' }],
      });
    }
    if (u.includes('api.github.com/search/repositories')) {
      if (u.includes('ollama')) {
        return mockResponse({
          items: [
            { full_name: 'localai/ollama-invoice-rag', html_url: 'https://github.com/localai/ollama-invoice-rag', description: 'Private local PDF invoice RAG with Ollama', stargazers_count: 520, language: 'Python' },
          ],
        });
      }
      return mockResponse({
        items: [
          { full_name: 'acme/rust-agent', html_url: 'https://github.com/acme/rust-agent', description: 'Fast agent', stargazers_count: 800, language: 'Rust' },
          { full_name: 'acme/ts-sdk', html_url: 'https://github.com/acme/ts-sdk', description: 'TS SDK', stargazers_count: 400, language: 'TypeScript' },
        ],
      });
    }
    if (u.includes('deutsche-startups.de')) {
      return mockResponse('<rss><channel><item><title>Berlin AI Startup raises €4M</title><link>https://de.example/1</link><description>Seed round</description></item></channel></rss>');
    }
    if (u.includes('tag/finland/feed')) {
      return mockResponse('<rss><channel><item><title>Helsinki Quantum Startup Launch</title><link>https://fi.example/1</link><description>Nordic deep tech</description></item></channel></rss>');
    }
    if (u.includes('en.ain.ua')) {
      return mockResponse('<rss><channel><item><title>Kyiv Defense-Tech Startup</title><link>https://ua.example/1</link><description>Ukraine engineering</description></item></channel></rss>');
    }
    if (u.includes('pandaily.com')) {
      return mockResponse('<rss><channel><item><title>Shenzhen Robotics Startup</title><link>https://cn.example/1</link><description>China hardware AI</description></item></channel></rss>');
    }
    if (u.includes('news.google.com')) {
      return mockResponse('<rss><channel><item><title>AI Agent Launch on X - X</title><link>https://x.example/1</link><description>Startup builder launch</description></item></channel></rss>');
    }
    if (u.includes('efts.sec.gov')) {
      return mockResponse({
        hits: {
          hits: [
            {
              _source: {
                ciks: ['0002161778'],
                display_names: ['Nadhi AI, Inc.  (CIK 0002161778)'],
                file_date: '2026-12-09',
                biz_locations: ['San Francisco, CA'],
                adsh: '0002161778-26-000001',
              },
            },
          ],
        },
      });
    }
    if (u.includes('v2ex.com')) {
      return mockResponse([
        {
          title: 'Built an open-source AI agent runner',
          url: 'https://v2ex.example/1',
          content: 'Python agent workflow tool',
          replies: 42,
          node: { name: 'create', title: '分享创造' },
        },
      ]);
    }
    return mockResponse({}, 404);
  };

  try {
    assert.equal(await radar.isTechRadarStale(4), true);
    const payload = await radar.refreshTechRadar();

    assert.ok(payload.items.length >= 8, `Expected >= 8 radar items, got ${payload.items.length}`);
    assert.ok(payload.languageTrends.length >= 2, 'Expected rising language trends');
    assert.equal(payload.languageTrends[0].language, 'Rust');
    assert.equal(payload.languageTrends[0].totalStars7d, 800);

    assert.ok(payload.report, 'Expected GlobalStartupReport to be generated and stored');
    assert.ok(payload.report.earlySignalCount >= 4, `Expected >= 4 early signals, got ${payload.report.earlySignalCount}`);
    assert.ok(payload.report.hotVerticals.length >= 1, 'Expected at least 1 converged hot vertical');
    assert.equal(payload.report.regionalBriefs.length, 5, 'Expected 5 regional briefs');
    assert.equal(payload.report.industryBoom.length, 7, 'Expected 7 industry sectors in scoreboard');
    const insuranceSector = payload.report.industryBoom.find((s) => s.industry === 'Insurance & Risk');
    assert.ok(insuranceSector && insuranceSector.ycBatchCount >= 1, 'Expected Insurance & Risk YC count');
    assert.ok(insuranceSector.samples.some((s) => s.name === 'Rote' && s.whatTheyBuild.includes('claims')), 'Expected exact startup + whatTheyBuild');
    assert.ok(payload.report.localLlmBuilds && payload.report.localLlmBuilds.builds.length >= 1, 'Expected Local LLM builder entries');
    assert.ok(payload.report.whereYouStand.recommendedAction.length > 10);

    const hasSecFormD = payload.items.some((i) => i.source === 'SEC EDGAR Form D' && i.stage === 'early_signal');
    assert.ok(hasSecFormD, 'Expected SEC EDGAR Form D early_signal item');

    const regions = new Set(payload.items.map((i) => i.region));
    for (const expected of ['USA / YC', 'China', 'Germany / EU', 'Finland / Nordics', 'Ukraine', 'Global']) {
      assert.ok(regions.has(expected), `Missing region ${expected} in ${[...regions].join(', ')}`);
    }

    assert.equal(await radar.isTechRadarStale(4), false);

    // Verify saved items survive subsequent refresh and delta is computed against previousReport
    const firstId = payload.items[0].id;
    const savedItem = await radar.toggleSaveRadarItem(firstId);
    assert.equal(savedItem.saved, true);

    const afterSecondRefresh = await radar.refreshTechRadar();
    const stillSaved = afterSecondRefresh.items.find((i) => i.id === firstId);
    assert.ok(stillSaved && stillSaved.saved === true, 'Saved item should survive refresh');
    assert.notEqual(afterSecondRefresh.report.industryBoom[0].delta, null, 'Expected numeric delta vs previous saved report');

    console.log(
      `PASS: RSS/Atom parser, SEC Form D + V2EX + Local LLM builds + 7-sector scoreboard (${insuranceSector.samples[0].name}), multi-country diversity (${regions.size} regions), rising languages (${payload.languageTrends.map((l) => l.language).join(', ')}), 4h staleness, and bookmark persistence verified.`,
    );
  } finally {
    global.fetch = originalFetch;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
