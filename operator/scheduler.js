// Local-development fallback only. Production uses a single external cron that
// calls /api/cron/tick every minute; do not run this alongside it.
const cron = require('node-cron');

const baseUrl = process.env.VERA_BASE_URL || process.env.VERA_PUBLIC_URL || 'http://localhost:3000';

async function callEndpoint(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return data;
}

function authHeaders(extra = {}) {
  return {
    ...(process.env.SCHEDULER_SECRET
      ? { Authorization: `Bearer ${process.env.SCHEDULER_SECRET}` }
      : {}),
    ...extra,
  };
}

// One unified tick covers scheduler, gym, finance, family, WhatsApp, Notion, monitoring.
cron.schedule('* * * * *', async () => {
  try {
    const result = await callEndpoint('/api/cron/tick', { method: 'POST', headers: authHeaders() });
    if (!result.ok) console.warn('[Cron tick] Partial failures:', result);
  } catch (error) {
    console.error('[Cron tick] Failed:', error.message);
  }
}, { timezone: 'Asia/Kolkata' });

// Import bank/UPI transaction alert emails once daily.
cron.schedule(process.env.FINANCE_IMPORT_CRON || '15 2 * * *', async () => {
  try {
    const result = await callEndpoint('/api/finance/import', { method: 'POST', headers: authHeaders() });
    console.log('[Finance import]', result);
  } catch (error) {
    console.error('[Finance import] Failed:', error.message);
  }
}, { timezone: 'Asia/Kolkata' });

// Refresh the local Obsidian command center every five minutes (local vault only).
cron.schedule('*/5 * * * *', async () => {
  try {
    const result = await callEndpoint('/api/obsidian/sync', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({}),
    });
    if (result.filesWritten) console.log('[Obsidian sync]', result);
  } catch (error) {
    console.error('[Obsidian sync] Failed:', error.message);
  }
}, { timezone: 'Asia/Kolkata' });

console.log('VIRA local scheduler running. One unified tick per minute plus daily finance import and Obsidian sync.');
