import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { env, log, type EmailJob } from '@inkwheel/core';
import { getDb } from '@inkwheel/db';
import { mkdirSync, writeFileSync } from 'node:fs';
import nodemailer, { type Transporter } from 'nodemailer';
import { renderEmail } from './templates.js';

let transport: Transporter | null = null;
let mode: 'ses' | 'smtp' | 'outbox' = 'outbox';

/** SES when its keys are set, else SMTP_URL, else files in EMAIL_OUTBOX_DIR (development). */
export function mailer(): { transport: Transporter | null; mode: typeof mode } {
  if (transport || mode !== 'outbox') return { transport, mode };
  if (env.email.sesKey && env.email.sesSecret) {
    const ses = new SESv2Client({ region: env.email.sesRegion, credentials: { accessKeyId: env.email.sesKey, secretAccessKey: env.email.sesSecret } });
    transport = nodemailer.createTransport({ SES: { sesClient: ses, SendEmailCommand } } as never);
    mode = 'ses';
  } else if (env.email.smtpUrl) {
    transport = nodemailer.createTransport(env.email.smtpUrl);
    mode = 'smtp';
  }
  return { transport, mode };
}

export async function sendEmail(job: EmailJob): Promise<void> {
  const to = job.to.trim().toLowerCase();
  const required = ['receipt', 'security', 'deletion_scheduled', 'deletion_done', 'export_ready', 'consent_result', 'support_reply', 'staff_invite', 'verify_email', 'reset_password'].includes(job.template);
  const sup = await getDb().selectFrom('email_suppressions').select('reason').where('email', '=', to).executeTakeFirst();
  // A hard bounce or complaint stops all non-required email to that address.
  if (sup && (!required || sup.reason === 'hard_bounce')) {
    log.info({ template: job.template }, 'email suppressed');
    return;
  }
  const m = renderEmail(job.template, job.language === 'id' ? 'id' : 'en', job.data, job.playerId ?? null);
  const { transport: t, mode: md } = mailer();
  if (!t) {
    const dir = process.env.EMAIL_OUTBOX_DIR || '/tmp/inkwheel-outbox';
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/${Date.now()}-${job.template}.eml.json`, JSON.stringify({ to, subject: m.subject, text: m.text }, null, 2));
    log.warn({ template: job.template }, 'no email provider set (SES keys or SMTP_URL); written to the outbox folder');
    return;
  }
  await t.sendMail({
    from: `Inkwheel <${env.email.from}>`,
    to,
    subject: m.subject,
    text: m.text,
    html: m.html,
    headers: m.unsubscribeUrl ? { 'List-Unsubscribe': `<${m.unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined,
  });
  log.info({ template: job.template, via: md }, 'email sent');
}
