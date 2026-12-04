// Isolated SQLite + mocked mail delivery tests for VIRA retry, catch-up, and auth fixes.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vira-mail-reliability-'));
process.env.SCHEDULER_DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.GYM_EXCEL_PATH = path.join(os.tmpdir(), 'vira-no-legacy-workbook.xlsx');
process.env.OPENAI_API_KEY = '';
process.env.RESEND_API_KEY = 're_test_dummy';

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

let mailShouldFail = false;
const sentEmails = [];

const gmailPath = require.resolve('../lib/google/gmail.ts');
require.cache[gmailPath] = {
  id: gmailPath,
  filename: gmailPath,
  loaded: true,
  exports: {
    sendWithConnectedGmail: async (input) => {
      if (mailShouldFail) return { attempted: true, sent: false, error: 'Simulated transient failure' };
      sentEmails.push({ ...input, provider: 'gmail' });
      return { attempted: true, sent: true, messageId: `msg-${sentEmails.length}` };
    },
  },
};

const resendPath = require.resolve('resend');
require.cache[resendPath] = {
  id: resendPath,
  filename: resendPath,
  loaded: true,
  exports: {
    Resend: class FakeResend {
      constructor() {
        this.emails = {
          send: async (input) => {
            if (mailShouldFail) return { data: null, error: { message: 'Simulated Resend failure' } };
            sentEmails.push({ ...input, provider: 'resend' });
            return { data: { id: `res-${sentEmails.length}` }, error: null };
          },
        };
      }
    },
  },
};

const googleDbPath = require.resolve('../lib/google/db.ts');
require.cache[googleDbPath] = {
  id: googleDbPath,
  filename: googleDbPath,
  loaded: true,
  exports: { getGoogleTaskLink: () => null },
};

const googleSyncPath = require.resolve('../lib/google/sync.ts');
require.cache[googleSyncPath] = {
  id: googleSyncPath,
  filename: googleSyncPath,
  loaded: true,
  exports: { syncTaskToGoogle: async () => ({ calendar: 'disabled', tasks: 'disabled' }) },
};

const schedulerDb = require('../lib/scheduler/db.ts');
const schedulerReminders = require('../lib/scheduler/reminders.ts');
const gymDb = require('../lib/gym/db.ts');
const gymReminders = require('../lib/gym/reminders.ts');
const financeControl = require('../lib/finance/control.ts');
const financeEmail = require('../lib/finance/email.ts');
const familyDb = require('../lib/family/db.ts');
const familyReminders = require('../lib/family/reminders.ts');
const monitor = require('../lib/monitoring/monitor.ts');

function nextFutureWeekday(weekdayTarget) {
  const now = new Date();
  for (let i = 1; i <= 14; i += 1) {
    const dt = new Date(now.getTime() + i * 86_400_000);
    const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(dt);
    const wd = new Date(`${key}T12:00:00Z`).getUTCDay();
    if (wd === weekdayTarget) return key;
  }
  throw new Error('Could not find future weekday');
}

async function main() {
  const db = await schedulerDb.getSchedulerDb();
  await schedulerDb.updateSchedulerSettings({
    reminderEmail: 'soumyasubhrajit@gmail.com',
    emailEnabled: true,
    checkInEnabled: true,
    checkInIntervalHours: 1,
    checkInStartTime: '08:00',
    checkInEndTime: '22:00',
  });

  // 1. Scheduler task reminder +120m grace window & failure retry
  const todayKey = nextFutureWeekday(1); // Future Monday (+1..14d)
  const taskScheduled = new Date(`${todayKey}T07:15:00+05:30`);
  await schedulerDb.createTask({
    title: 'Morning Briefing Task',
    taskDate: todayKey,
    startTime: '07:15',
    scheduledAt: taskScheduled.toISOString(),
    personalityId: 'builder',
    priority: 1,
    reminderMinutes: 10,
    reminderChannel: 'both',
  });

  mailShouldFail = true;
  const taskLateFail = await schedulerReminders.dispatchDueReminders(new Date(`${todayKey}T08:45:00+05:30`)); // +90m late!
  assert.equal(taskLateFail.failed, 1, 'Expected task reminder attempt 90m after scheduled time');
  assert.equal(taskLateFail.sent, 0);

  mailShouldFail = false;
  const taskLateRetry = await schedulerReminders.dispatchDueReminders(new Date(`${todayKey}T09:00:00+05:30`)); // +105m late, retry!
  assert.equal(taskLateRetry.sent, 1, 'Failed task reminder should retry inside 120m window');
  const taskDedup = await schedulerReminders.dispatchDueReminders(new Date(`${todayKey}T09:05:00+05:30`));
  assert.equal(taskDedup.sent, 0, 'Task reminder must not duplicate after send');

  // 1b. Two overlapping ticks must send the same task reminder exactly once.
  const concKey = nextFutureWeekday(2);
  await schedulerDb.createTask({
    title: 'Concurrent Reminder Task',
    taskDate: concKey,
    startTime: '11:00',
    scheduledAt: new Date(`${concKey}T11:00:00+05:30`).toISOString(),
    personalityId: 'builder',
    priority: 1,
    reminderMinutes: 0,
    reminderChannel: 'both',
  });
  const beforeConcurrent = sentEmails.length;
  const concurrentAt = new Date(`${concKey}T11:00:00+05:30`);
  const [tickA, tickB] = await Promise.all([
    schedulerReminders.dispatchDueReminders(concurrentAt),
    schedulerReminders.dispatchDueReminders(concurrentAt),
  ]);
  assert.equal(tickA.sent + tickB.sent, 1, 'Overlapping ticks must not double-send a task reminder');
  assert.equal(sentEmails.length - beforeConcurrent, 1, 'Only one reminder email may leave for a task');

  // 2. Gym OS catch-up, retry after failure, non-overlapping launch, exact no-duplicate
  const friKey = nextFutureWeekday(5); // Future Friday (Chest B)
  await gymDb.getGymOsSnapshot(friKey);
  mailShouldFail = true;
  const gymFail = await gymReminders.dispatchGymReminders(new Date(`${friKey}T20:30:00+05:30`));
  assert.equal(gymFail.status, 'failed');
  assert.equal(gymFail.slot, 'briefing');

  // Retry 30m later (inside launch 20:55 exact window AND briefing catch-up -> 21:00 sends BOTH briefing & launch!)
  mailShouldFail = false;
  const gymCatchup = await gymReminders.dispatchGymReminders(new Date(`${friKey}T21:00:00+05:30`));
  assert.equal(gymCatchup.status, 'sent');
  assert.deepEqual(gymCatchup.slots, ['briefing', 'launch']);

  const gymDup = await gymReminders.dispatchGymReminders(new Date(`${friKey}T21:01:00+05:30`));
  assert.equal(gymDup.status, 'already-attempted');
  assert.equal(gymDup.sent, 0);

  // Even at 21:08 (catch-up window between launch and checkpoint-1), must not resend
  const gymDupLate = await gymReminders.dispatchGymReminders(new Date(`${friKey}T21:08:00+05:30`));
  assert.equal(gymDupLate.sent, 0);

  // Checkpoint-1 at 21:15 sends cleanly
  const gymCp1 = await gymReminders.dispatchGymReminders(new Date(`${friKey}T21:15:00+05:30`));
  assert.equal(gymCp1.status, 'sent');
  assert.equal(gymCp1.slot, 'checkpoint-1');

  // 3. Finance email retry after failed attempt & stale 'sending'
  await financeControl.controlDb();
  await financeControl.saveFinancePreferences({ dailyLimit: 500, emailEnabled: true, emailTime: '21:00' });
  const finDay = nextFutureWeekday(2);
  mailShouldFail = true;
  const finFail = await financeEmail.dispatchFinanceEmail(new Date(`${finDay}T21:10:00+05:30`));
  assert.equal(finFail.status, 'failed');

  mailShouldFail = false;
  const finRetry = await financeEmail.dispatchFinanceEmail(new Date(`${finDay}T21:20:00+05:30`));
  assert.equal(finRetry.status, 'sent', 'Failed finance email must retry automatically');
  const finDup = await financeEmail.dispatchFinanceEmail(new Date(`${finDay}T21:25:00+05:30`));
  assert.equal(finDup.status, 'already-sent');

  // Simulate stale 'sending' > 2m old recovery
  const finDay2 = nextFutureWeekday(3);
  await db.run(
    "INSERT INTO finance_email_deliveries(day, status, updated_at) VALUES (?, 'sending', ?)",
    finDay2,
    new Date(Date.now() - 3 * 60_000).toISOString(),
  );
  const finStaleReclaim = await financeEmail.dispatchFinanceEmail(new Date(`${finDay2}T21:15:00+05:30`));
  assert.equal(finStaleReclaim.status, 'sent', 'Stale sending finance claim must recover');

  // 4. Family Vault failed send retries cleanly without duplicating task
  const policyDay = nextFutureWeekday(4);
  await familyDb.createFamilyPolicy({
    holder: 'Mom',
    category: 'lic',
    title: 'Test LIC Policy',
    nextDueDate: policyDay,
    maturityDate: '',
    status: 'active',
  });
  const familyCheckAt = new Date(`${policyDay}T10:00:00+05:30`);
  mailShouldFail = true;
  const famFail = await familyReminders.dispatchFamilyReminders(familyCheckAt);
  assert.equal(famFail.triggered, 1);
  assert.equal(famFail.emailed, 0);

  mailShouldFail = false;
  const famRetry = await familyReminders.dispatchFamilyReminders(familyCheckAt);
  assert.equal(famRetry.triggered, 1);
  assert.equal(famRetry.emailed, 1, 'Failed family vault reminder must retry on next tick');
  const famTasks = (await schedulerDb.getTasksForDate(policyDay)).filter((t) => t.title.includes('Test LIC Policy'));
  assert.equal(famTasks.length, 1, 'Family retry must not create duplicate tasks');

  // 5. Monitoring Morning Briefing retries email_sent=0 and catches up until 16:00 IST
  const monDay = nextFutureWeekday(6);
  mailShouldFail = true;
  const monFail = await monitor.runMonitoringTick(new Date(`${monDay}T08:00:00+05:30`), { includeBackgroundIntel: false });
  assert(monFail.alertsCreated >= 1);
  assert.equal(monFail.briefingGenerated, false);
  const failedBriefAlert = await db.get('SELECT email_sent FROM monitoring_alerts WHERE dedupe_key = ?', `briefing:${monDay}`);
  assert.equal(failedBriefAlert.email_sent, 0);

  mailShouldFail = false;
  const monRetry = await monitor.runMonitoringTick(new Date(`${monDay}T14:30:00+05:30`), { includeBackgroundIntel: false });
  assert.equal(monRetry.briefingGenerated, true, 'Morning briefing with email_sent=0 must retry up to 16:00 IST');
  const sentBriefAlert = await db.get('SELECT email_sent FROM monitoring_alerts WHERE dedupe_key = ?', `briefing:${monDay}`);
  assert.equal(sentBriefAlert.email_sent, 1);

  const monDup = await monitor.runMonitoringTick(new Date(`${monDay}T15:00:00+05:30`), { includeBackgroundIntel: false });
  assert.equal(monDup.briefingGenerated, false, 'Already emailed morning briefing must not duplicate');

  console.log(`PASS: all retry locks, catch-up windows, and dedupe guards passed (${sentEmails.length} mocked emails verified).`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Windows keeps the in-process SQLite file locked until process exit
    }
  });
