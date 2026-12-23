import { createHmac } from 'node:crypto';
import { env } from '@inkwheel/core';

type Lang = 'en' | 'id';

const T: Record<string, Record<Lang, { subject: string; lines: string[]; cta?: string }>> = {
  receipt: {
    en: { subject: 'Your Inkwheel gems have arrived', lines: ['Thank you for supporting Inkwheel!', 'Order {orderId}: Rp{amountIdr} became {gems} gems.', 'They are already in your wallet.'] },
    id: { subject: 'Permata Inkwheel kamu sudah masuk', lines: ['Terima kasih sudah mendukung Inkwheel!', 'Pesanan {orderId}: Rp{amountIdr} menjadi {gems} permata.', 'Permata sudah ada di dompetmu.'] },
  },
  security: {
    en: { subject: 'Inkwheel account notice', lines: ['{message}'] },
    id: { subject: 'Pemberitahuan akun Inkwheel', lines: ['{message}'] },
  },
  deletion_scheduled: {
    en: { subject: 'Your Inkwheel account will be deleted', lines: ['You asked us to delete your Inkwheel account.', 'It will be deleted on {date}.', 'Changed your mind? Sign in before then and tap Cancel deletion.'], cta: 'Open Inkwheel' },
    id: { subject: 'Akun Inkwheel kamu akan dihapus', lines: ['Kamu meminta penghapusan akun Inkwheel.', 'Akun akan dihapus pada {date}.', 'Berubah pikiran? Masuk sebelum tanggal itu dan ketuk Batalkan penghapusan.'], cta: 'Buka Inkwheel' },
  },
  deletion_done: {
    en: { subject: 'Your Inkwheel account has been deleted', lines: ['Your Inkwheel account and its personal data have been deleted.', 'Payment records are kept without your name, as tax law requires.', 'This is the last email we send to this address.'] },
    id: { subject: 'Akun Inkwheel kamu sudah dihapus', lines: ['Akun Inkwheel dan data pribadinya sudah dihapus.', 'Catatan pembayaran disimpan tanpa namamu, sesuai aturan pajak.', 'Ini email terakhir dari kami ke alamat ini.'] },
  },
  export_ready: {
    en: { subject: 'Your Inkwheel data is ready', lines: ['The copy of your data you asked for is ready.', 'Download it in the game: Settings, Privacy, Download my data. The file is kept for 7 days.'], cta: 'Open Inkwheel' },
    id: { subject: 'Data Inkwheel kamu sudah siap', lines: ['Salinan data yang kamu minta sudah siap.', 'Unduh di game: Pengaturan, Privasi, Unduh dataku. File disimpan 7 hari.'], cta: 'Buka Inkwheel' },
  },
  consent_result: {
    en: { subject: 'Choose what {childName} can do in Inkwheel', lines: ['Thank you for verifying with Kids Web Services.', 'Your child, {childName}, plays Inkwheel. Please choose which features they may use.', 'You can come back to this link at any time to change your choices or withdraw consent.'], cta: 'Choose permissions' },
    id: { subject: 'Pilih apa yang boleh dilakukan {childName} di Inkwheel', lines: ['Terima kasih sudah melakukan verifikasi dengan Kids Web Services.', 'Anakmu, {childName}, bermain Inkwheel. Silakan pilih fitur yang boleh digunakan.', 'Kamu bisa kembali ke tautan ini kapan saja untuk mengubah pilihan atau mencabut izin.'], cta: 'Pilih izin' },
  },
  support_reply: {
    en: { subject: 'Inkwheel support replied', lines: ['{body}', 'Reply in the game under Settings, Help, or to this email.'] },
    id: { subject: 'Balasan dari dukungan Inkwheel', lines: ['{body}', 'Balas di game lewat Pengaturan, Bantuan, atau balas email ini.'] },
  },
  staff_invite: {
    en: { subject: 'Your Inkwheel admin account', lines: ['An admin account was created for you.', 'Sign in at {link} with this email and the temporary password your owner gave you, then set up two-factor sign-in.'] },
    id: { subject: 'Akun admin Inkwheel kamu', lines: ['Akun admin dibuat untukmu.', 'Masuk di {link} dengan email ini dan kata sandi sementara dari pemilik, lalu atur verifikasi dua langkah.'] },
  },
  verify_email: {
    en: { subject: 'Confirm your Inkwheel email', lines: ['Tap the button to confirm this email address for your Inkwheel account.', 'The link works once and expires in 1 hour. If you did not sign up, ignore this email.'], cta: 'Confirm email' },
    id: { subject: 'Konfirmasi email Inkwheel kamu', lines: ['Ketuk tombol untuk mengonfirmasi alamat email akun Inkwheel kamu.', 'Tautan hanya berlaku sekali dan kedaluwarsa dalam 1 jam. Jika kamu tidak mendaftar, abaikan email ini.'], cta: 'Konfirmasi email' },
  },
  reset_password: {
    en: { subject: 'Reset your Inkwheel password', lines: ['We got a request to reset your Inkwheel password.', 'The link works once and expires in 1 hour. If this was not you, ignore this email: your password stays the same.'], cta: 'Choose a new password' },
    id: { subject: 'Atur ulang kata sandi Inkwheel', lines: ['Kami menerima permintaan untuk mengatur ulang kata sandi Inkwheel kamu.', 'Tautan hanya berlaku sekali dan kedaluwarsa dalam 1 jam. Jika ini bukan kamu, abaikan email ini: kata sandimu tidak berubah.'], cta: 'Pilih kata sandi baru' },
  },
  marketing: {
    en: { subject: '{subject}', lines: ['{body}'] },
    id: { subject: '{subject}', lines: ['{body}'] },
  },
};

function fill(s: string, d: Record<string, unknown>): string {
  return s.replace(/\{(\w+)\}/g, (_m, k: string) => {
    const v = d[k];
    if (typeof v === 'number') return v.toLocaleString('id-ID');
    return v === undefined || v === null ? '' : String(v);
  });
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function unsubscribeUrl(playerId: string, kind: string): string {
  const body = Buffer.from(`${playerId}:${kind}`).toString('base64url');
  const sig = createHmac('sha256', env.authSecret).update(body).digest('base64url');
  return `${env.publicUrl}/v1/email/unsubscribe?token=${body}.${sig}`;
}

export function renderEmail(template: string, lang: Lang, data: Record<string, unknown>, playerId: string | null): { subject: string; text: string; html: string; unsubscribeUrl: string | null } {
  const t = (T[template] ?? T.security!)[lang];
  const subject = fill(t.subject, data);
  const lines = t.lines.map((l) => fill(l, data));
  const link = typeof data.link === 'string' ? data.link : env.publicUrl;
  const unsub = template === 'marketing' && playerId ? unsubscribeUrl(playerId, 'marketing') : null;
  const footer = lang === 'id' ? 'Inkwheel oleh Yudi Iswandi, Indonesia. privacy@inkwheel.yudi.page' : 'Inkwheel by Yudi Iswandi, Indonesia. privacy@inkwheel.yudi.page';
  const text = [...lines, '', t.cta ? `${fill(t.cta, data)}: ${link}` : '', unsub ? `Unsubscribe: ${unsub}` : '', footer].filter((x) => x !== '').join('\n');
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#F7FAF8;font-family:Arial,Helvetica,sans-serif;color:#181C1B">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:480px;background:#ffffff;border-radius:16px" cellpadding="0" cellspacing="0">
<tr><td style="padding:20px 24px;background:#004F45;border-radius:16px 16px 0 0;color:#ffffff;font-size:22px;font-weight:bold">Inkwheel</td></tr>
<tr><td style="padding:24px;font-size:16px;line-height:24px">${lines.map((l) => `<p style="margin:0 0 12px">${esc(l)}</p>`).join('')}
${t.cta ? `<p style="margin:20px 0 0"><a href="${esc(link)}" style="display:inline-block;background:#FC5929;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:12px">${esc(fill(t.cta, data))}</a></p>` : ''}
</td></tr>
<tr><td style="padding:16px 24px;font-size:12px;color:#5B6461">${esc(footer)}${unsub ? `<br><a href="${esc(unsub)}" style="color:#5B6461">${lang === 'id' ? 'Berhenti berlangganan' : 'Unsubscribe'}</a>` : ''}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html, unsubscribeUrl: unsub };
}
