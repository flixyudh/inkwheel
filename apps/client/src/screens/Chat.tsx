import { QUICK_CHAT } from '@inkwheel/catalog';
import type { ChatMessageDto } from '@inkwheel/proto';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtTime } from '../i18n/index.js';
import { errorCopy, get } from '../net/api.js';
import { rt } from '../net/realtime.js';
import { useChat } from '../stores/chat.js';
import { useSession } from '../stores/session.js';
import { useNav } from '../stores/nav.js';
import { Button, Icon, Screen } from '../ui/components.js';
import { openBlock, openReport } from '../modals/dialogs.js';

/** One chat channel: a friend DM, the clan, your region or global. Free text plus quick-chat. */
export default function Chat({ params }: { params: Record<string, string> }) {
  const { t, i18n } = useTranslation();
  const channel = decodeURIComponent(params.channel ?? 'global');
  const me = useSession((s) => s.me)!;
  const lines = useChat((s) => s.channels[channel] ?? []);
  const err = useChat((s) => s.error[channel]);
  const [text, setText] = useState('');
  const [quick, setQuick] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const c = useChat.getState();
    c.setActive(channel);
    rt.subscribe(channel);
    void get<{ items: ChatMessageDto[] }>(`/v1/chat/${encodeURIComponent(channel)}`).then((r) => c.setHistory(channel, r.items)).catch(() => undefined);
    return () => {
      c.setActive(null);
      if (!channel.startsWith('dm:') && !channel.startsWith('clan:')) rt.unsubscribe(channel);
    };
  }, [channel]);
  useEffect(() => end.current?.scrollIntoView({ block: 'end' }), [lines.length]);

  const isDm = channel.startsWith('dm:');
  // Under-16s may only use quick-chat with strangers; friends DMs and clan chat allow free text when a parent agreed.
  const young = me.ageBand === 'under13' || me.ageBand === '13to15';
  const freeAllowed = !young || isDm || channel.startsWith('clan:');
  const title = isDm ? params.name ?? t('chat.dm', 'Message') : channel.startsWith('clan:') ? t('chat.clan', 'Clan chat') : channel === 'global' ? t('chat.global', 'Global chat') : t('chat.region', 'Regional chat');
  const phrase = (id: number) => {
    const q = QUICK_CHAT.find((x) => x.id === id);
    return q ? (i18n.language === 'id' ? q.id_ : q.en) : '';
  };
  const send = (body?: string, quickId?: number) => {
    const clientMsgId = crypto.randomUUID();
    const ok = rt.send({ t: 'chat.send', d: { channel, body, quickId, clientMsgId } });
    if (!ok) return;
    useChat.getState().setError(channel, null);
    useChat.getState().add(channel, { id: '', channel, from: { id: me.id, name: me.displayName, frame: me.loadout.frame }, body, quickId, ts: new Date().toISOString(), pending: true, clientMsgId });
  };
  const [seenTip, setSeenTip] = useState(() => localStorage.getItem('iw.chatTip') === '1');
  return (
    <Screen title={title}>
      {!seenTip && (
        <div className="banner info">
          <span className="grow">{t('chat.safety', 'Don’t share personal details like your address, school or phone number. Tap the flag on a message to report it, or block the sender.')}</span>
          <Button size="s" onClick={() => (localStorage.setItem('iw.chatTip', '1'), setSeenTip(true))}>{t('common.ok', 'OK')}</Button>
        </div>
      )}
      <div className="chat-log" role="log" aria-live="polite">
        {lines.map((m, i) => {
          const mine = m.from.id === me.id;
          return (
            <div key={m.id || m.clientMsgId || i} className={`bubble${mine ? ' mine' : ''}${m.pending ? ' pending' : ''}`}>
              {!mine && <button className="who" onClick={() => useNav.getState().push(`/player/${m.from.id}`)}>{m.from.name}{m.from.clanTag ? ` [${m.from.clanTag}]` : ''}</button>}
              <span>{m.quickId ? phrase(m.quickId) : m.body}</span>
              <span className="meta">
                {fmtTime(m.ts)}
                {!mine && m.id && (
                  <>
                    <button aria-label={t('report.title', 'Report')} onClick={() => openReport({ type: 'message', id: m.id, name: m.from.name, text: m.body ?? phrase(m.quickId ?? 0), context: { channel } })}><Icon name="flag" style={{ fontSize: 14 }} /></button>
                    <button aria-label={t('block.short', 'Block')} onClick={() => openBlock(m.from.id, m.from.name)}><Icon name="block" style={{ fontSize: 14 }} /></button>
                  </>
                )}
              </span>
            </div>
          );
        })}
        {!lines.length && <p className="label muted center">{t('chat.empty', 'Say hi to the room.')}</p>}
        <div ref={end} />
      </div>
      {err && <div className="banner bad">{errorCopy(err.code, { time: err.until ? fmtTime(err.until) : '' })}</div>}
      {quick && (
        <div className="row wrap">
          {QUICK_CHAT.map((q) => <button key={q.id} className="chip" onClick={() => (send(undefined, q.id), setQuick(false))}>{phrase(q.id)}</button>)}
        </div>
      )}
      <form className="row" onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        send(text.trim().slice(0, 200));
        setText('');
      }}>
        <Button icon="bolt" aria-label={t('chat.quick', 'Quick chat')} onClick={() => setQuick(!quick)} />
        {freeAllowed ? (
          <>
            <input className="input grow" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('chat.placeholder', 'Message')} aria-label={t('chat.placeholder', 'Message')} />
            <Button type="submit" variant="primary" icon="send" aria-label={t('common.send', 'Send')} />
          </>
        ) : (
          <span className="label muted grow">{t('chat.quickOnly', 'With players you don’t know, you can use quick chat.')}</span>
        )}
      </form>
    </Screen>
  );
}
