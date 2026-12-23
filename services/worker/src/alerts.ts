import { env, log, newValkey } from '@inkwheel/core';

/** Sends a line to the operator's Telegram chat; logs only when the bot keys are not set. */
export async function alert(text: string): Promise<boolean> {
  const token = env.telegram.token;
  const chat = env.telegram.chatId;
  if (!token || !chat) {
    log.warn({ alert: text }, 'alert (Telegram keys not set)');
    return false;
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: `Inkwheel: ${text}`.slice(0, 4000), disable_web_page_preview: true }),
    });
    if (!res.ok) log.warn({ status: res.status }, 'telegram alert failed');
    return res.ok;
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'telegram alert failed');
    return false;
  }
}

function describe(msg: Record<string, unknown>): string {
  switch (msg.kind) {
    case 'urgent_report':
      return `Urgent report ${String(msg.reportId)} (${String(msg.reason)}). Check the reports queue.`;
    case 'payment':
      return `Payment problem: ${String(msg.detail ?? '')}`;
    default:
      return `${String(msg.kind ?? 'alert')}: ${JSON.stringify(msg).slice(0, 500)}`;
  }
}

/** Forwards ops:alert messages published by any service to Telegram, with a 1-minute de-duplication. */
export async function startAlertRelay(): Promise<() => Promise<void>> {
  const sub = newValkey();
  const recent = new Map<string, number>();
  await sub.subscribe('ops:alert');
  sub.on('message', (_ch, raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      msg = { kind: 'alert', text: raw };
    }
    const text = describe(msg);
    const now = Date.now();
    if ((recent.get(text) ?? 0) > now - 60_000) return;
    recent.set(text, now);
    void alert(text);
  });
  return async () => {
    await sub.quit();
  };
}
