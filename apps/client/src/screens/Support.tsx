import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtDate } from '../i18n/index.js';
import { post } from '../net/api.js';
import { refresh, useApi } from '../net/hooks.js';
import { useUi } from '../stores/ui.js';
import { Button, Field, Screen } from '../ui/components.js';

const TOPICS = ['payment', 'account', 'race', 'bug', 'safety', 'privacy', 'other'] as const;
const TOPIC_LABEL: Record<string, string> = { payment: 'Payment or gems', account: 'My account', race: 'A race', bug: 'Something is broken', safety: 'Someone made me feel unsafe', privacy: 'My data and privacy', other: 'Something else' };

interface Ticket {
  id: string;
  topic: string;
  status: string;
  createdAt: string;
  messages: { author: 'you' | 'support'; body: string; at: string }[];
}

/** Help and support: the in-game form, your tickets and replies, and the support email. */
export default function Support({ params }: { params: Record<string, string> }) {
  const { t } = useTranslation();
  const [topic, setTopic] = useState<string>(params.topic ?? '');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<Record<string, string>>({});
  const q = useApi<{ items: Ticket[] }>('/v1/support/tickets');
  const send = async () => {
    setBusy(true);
    try {
      await post('/v1/support/tickets', { topic, body: body.trim() }, true);
      setBody('');
      setTopic('');
      refresh('/v1/support/tickets');
      useUi.getState().toast({ text: t('support.sent', 'Sent. We reply within 2 working days.'), kind: 'success' });
    } catch (e) {
      useUi.getState().toast({ text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen title={t('settings.support', 'Help and support')}>
      {topic === 'safety' && <div className="banner bad">{t('support.danger', 'If you or someone else is in danger right now, contact local emergency services first.')}</div>}
      <div className="card pad col">
        <Field label={t('support.topic', 'What is it about?')}>
          <select className="input" value={topic} onChange={(e) => setTopic(e.target.value)}>
            <option value="" disabled>{t('support.pick', 'Pick one')}</option>
            {TOPICS.map((x) => <option key={x} value={x}>{t(`support.t.${x}`, TOPIC_LABEL[x]!)}</option>)}
          </select>
        </Field>
        <Field label={t('support.body', 'Tell us what happened')}>
          <textarea className="input" maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <Button variant="primary" loading={busy} disabled={!topic || !body.trim()} onClick={() => void send()}>{t('common.send', 'Send')}</Button>
        <p className="label muted">{t('support.email', 'You can also email support@inkwheel.yudi.page. Privacy requests: privacy@inkwheel.yudi.page.')}</p>
      </div>
      {(q.data?.items ?? []).map((tk) => (
        <div key={tk.id} className="card pad col">
          <div className="row between"><span className="title">{t(`support.t.${tk.topic}`, TOPIC_LABEL[tk.topic] ?? tk.topic)}</span><span className="chip">{t(`support.status.${tk.status}`, tk.status)}</span></div>
          <span className="label muted">{fmtDate(tk.createdAt)}</span>
          {tk.messages.map((m, i) => (
            <div key={i} className={`bubble${m.author === 'you' ? ' mine' : ''}`}>
              {m.author === 'support' && <span className="who">{t('support.team', 'Inkwheel support')}</span>}
              <span style={{ whiteSpace: 'pre-wrap' }}>{m.body}</span>
            </div>
          ))}
          {tk.status !== 'closed' && (
            <div className="row">
              <input className="input grow" maxLength={1000} value={reply[tk.id] ?? ''} onChange={(e) => setReply({ ...reply, [tk.id]: e.target.value })} aria-label={t('support.reply', 'Reply')} placeholder={t('support.reply', 'Reply')} />
              <Button icon="send" aria-label={t('common.send', 'Send')} disabled={!reply[tk.id]?.trim()} onClick={async () => {
                await post(`/v1/support/tickets/${tk.id}/reply`, { body: reply[tk.id]!.trim() });
                setReply({ ...reply, [tk.id]: '' });
                refresh('/v1/support/tickets');
              }} />
            </div>
          )}
        </div>
      ))}
    </Screen>
  );
}
