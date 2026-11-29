import { NextRequest } from 'next/server';
import { getMonitoringSnapshot } from '@/lib/monitoring/monitor';
import { getTasksForDate } from '@/lib/scheduler/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function istToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export async function GET(request: NextRequest) {
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      request.signal.addEventListener('abort', close);

      const pushState = async () => {
        if (closed) return;
        try {
          const today = istToday();
          const [monitoring, tasks] = await Promise.all([
            getMonitoringSnapshot(),
            getTasksForDate(today).catch(() => []),
          ]);
          const payload = JSON.stringify({
            monitoring,
            tasks: tasks.map((t) => ({
              id: t.id,
              title: t.title,
              startTime: t.startTime,
              scheduledAt: t.scheduledAt,
              status: t.status,
              reminderMinutes: t.reminderMinutes,
            })),
            serverTime: new Date().toISOString(),
          });
          controller.enqueue(encoder.encode(`event: state\ndata: ${payload}\n\n`));
        } catch {
          // ignore transient push failure
        }
      };

      await pushState();

      const interval = setInterval(() => {
        void pushState();
      }, 10_000);

      // Cleanly end stream before Vercel serverless timeout so EventSource reconnects smoothly
      const maxLifetime = setTimeout(() => {
        clearInterval(interval);
        close();
      }, 45_000);

      request.signal.addEventListener('abort', () => {
        clearInterval(interval);
        clearTimeout(maxLifetime);
      });
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
