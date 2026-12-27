// Isolated SQLite + mocked Resend/OpenAI test for Cross-App Inactivity Watchdog & Human Assistant Check-Ins.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vira-inactivity-test-'));
process.env.SCHEDULER_DB_PATH = path.join(tmpDir, 'test.sqlite');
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

const schedulerDb = require('../lib/scheduler/db.ts');
const viraMemory = require('../lib/vira/memory.ts');
const plannerDb = require('../lib/planner/db.ts');
const monitor = require('../lib/monitoring/monitor.ts');
const inactivity = require('../lib/monitoring/inactivity.ts');

async function main() {
  const originalFetch = global.fetch;
  const capturedEmails = [];

  global.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('api.resend.com/emails')) {
      capturedEmails.push(JSON.parse(String(init?.body || '{}')));
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 'mock-email-inactivity' }),
        text: async () => '{"id":"mock-email-inactivity"}',
        headers: new Headers({ 'content-type': 'application/json' }),
      };
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({}),
      text: async () => '',
      headers: new Headers({ 'content-type': 'application/json' }),
    };
  };

  try {
    // Seed profile & check assistant-only message does not fake user activity
    await viraMemory.saveViraMessage({ role: 'assistant', content: 'Older bot greeting' });

    const eveningIst = new Date('2026-12-27T16:00:00.000Z'); // 21:30 IST
    const initialPulse = await inactivity.computeAppActivityPulse(eveningIst);
    assert.equal(initialPulse.activeToday, false);
    assert.equal(initialPulse.tier, 'quiet_today');

    // 1. Trigger quiet_today watchdog: emails once + writes proactive message to VERA chat
    const run1 = await monitor.runInactivityWatchdog(eveningIst, { sendEmail: true });
    assert.equal(run1.triggered, true);
    assert.equal(run1.tier, 'quiet_today');
    assert.equal(run1.emailSent, true);
    assert.equal(run1.postedToChat, true);
    assert.equal(capturedEmails.length, 1);

    // 2. Second run same evening must dedupe cleanly
    const run2 = await monitor.runInactivityWatchdog(eveningIst, { sendEmail: true });
    assert.equal(run2.triggered, true);
    assert.equal(run2.postedToChat, false);
    assert.equal(capturedEmails.length, 1);

    const msgsAfter = await viraMemory.listViraMemories(10);
    const chatAfter = await viraMemory.listViraMessages(10);
    assert.ok(chatAfter.some((m) => m.role === 'assistant' && m.executedActions.includes('proactive_inactivity_checkin')));

    // 3. Replying to check-in saves memory, responds as assistant, and clears active inactivity alert
    const replyRes = await inactivity.replyToInactivityCheckIn('Busy with Mom today');
    assert.ok(replyRes.assistantReply.includes('Busy with Mom today'));
    const memsAfterReply = await viraMemory.listViraMemories(10);
    assert.ok(memsAfterReply.some((m) => m.fact.includes('Busy with Mom today')));
    const snapAfterReply = await monitor.getMonitoringSnapshot();
    assert.equal(snapAfterReply.alerts.filter((a) => a.kind === 'inactivity').length, 0);

    // 4. Test 48h & 72h silence escalation when user last message was 50h / 75h ago
    const db = await schedulerDb.getSchedulerDb();
    const hours50Ago = new Date(eveningIst.getTime() - 50 * 3_600_000).toISOString();
    await db.prepare('UPDATE vira_chat_messages SET created_at = ?').run(hours50Ago);
    const pulse48 = await inactivity.computeAppActivityPulse(eveningIst);
    assert.equal(pulse48.tier, 'silent_48h');

    const hours75Ago = new Date(eveningIst.getTime() - 75 * 3_600_000).toISOString();
    await db.prepare('UPDATE vira_chat_messages SET created_at = ?').run(hours75Ago);
    const pulse72 = await inactivity.computeAppActivityPulse(eveningIst);
    assert.equal(pulse72.tier, 'silent_72h');

    // 5. Real user action (submitting a job application today) flips pulse back to active
    await plannerDb.createJobApplication({
      company: 'MongoDB',
      role: 'Software Engineer 3',
      status: 'applied',
    });
    const pulseActive = await inactivity.computeAppActivityPulse(new Date());
    assert.equal(pulseActive.activeToday, true);
    assert.equal(pulseActive.tier, 'active');

    // 6. Verify single & bulk alert dismissal persist properly
    await db
      .prepare(
        "INSERT INTO monitoring_alerts (id, kind, severity, title, body, dedupe_key, email_sent, dismissed, created_at) VALUES (?, 'briefing', 'info', ?, 'Test body 1', 'test-d1', 0, 0, ?)",
      )
      .run('alert-d1', 'Test Alert 1', new Date().toISOString());
    await db
      .prepare(
        "INSERT INTO monitoring_alerts (id, kind, severity, title, body, dedupe_key, email_sent, dismissed, created_at) VALUES (?, 'briefing', 'info', ?, 'Test body 2', 'test-d2', 0, 0, ?)",
      )
      .run('alert-d2', 'Test Alert 2', new Date().toISOString());

    await monitor.dismissMonitoringAlert('alert-d1');
    const afterSingleDismiss = await monitor.getMonitoringSnapshot();
    assert.equal(afterSingleDismiss.alerts.some((a) => a.id === 'alert-d1'), false);
    assert.equal(afterSingleDismiss.alerts.some((a) => a.id === 'alert-d2'), true);

    const clearedCount = await monitor.dismissAllMonitoringAlerts();
    assert.ok(clearedCount >= 1);
    const afterBulkDismiss = await monitor.getMonitoringSnapshot();
    assert.equal(afterBulkDismiss.alerts.length, 0);

    console.log('PASS: Cross-app inactivity pulse, 9:15 PM / 48h / 72h escalation, chat & email dedupe, human check-in reply, and alert dismissal verified.');
  } finally {
    global.fetch = originalFetch;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
