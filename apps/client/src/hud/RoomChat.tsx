import { QUICK_CHAT } from '@inkwheel/catalog';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRace } from '../stores/race.js';
import { useSession } from '../stores/session.js';
import { sendRoom } from '../screens/play.js';
import { openReport } from '../modals/dialogs.js';
import { Button, Icon } from '../ui/components.js';

/** Pre-race and post-race room chat: quick-chat presets, plus free text where allowed. */
export function RoomChat() {
  const { t, i18n } = useTranslation();
  const lines = useRace((s) => s.chat);
  const view = useRace((s) => s.view);
  const me = useSession((s) => s.me);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  // Under-16s use quick-chat only with strangers; the server enforces it, the UI just leads with presets.
  const youngQuickOnly = me?.ageBand === 'under13' || me?.ageBand === '13to15';
  const phrase = (id: number) => {
    const q = QUICK_CHAT.find((x) => x.id === id);
    return q ? (i18n.language === 'id' ? q.id_ : q.en) : '';
  };
  return (
    <div className="card roomchat">
      <div className="card-head">
        <span className="title">{t('chat.room', 'Room chat')}</span>
        <Button size="s" variant="ghost" icon={open ? 'expand_more' : 'expand_less'} aria-label={t('chat.toggle', 'Show quick chat')} onClick={() => setOpen(!open)} />
      </div>
      <div className="chatlines" aria-live="polite">
        {lines.slice(-6).map((l, i) => (
          <div key={`${l.ts}-${i}`} className="row chatline">
            <b>{l.from.name}</b>
            <span className="grow">{l.quickId ? phrase(l.quickId) : l.body}</span>
            {l.from.id !== me?.id && (
              <button className="btn ghost s icon-only" aria-label={t('report.title', 'Report')} onClick={() => openReport({ type: 'message', id: `${view?.roomId}:${l.ts}`, name: l.from.name, text: l.body ?? phrase(l.quickId ?? 0), context: { roomId: view?.roomId } })}>
                <Icon name="flag" style={{ fontSize: 16 }} />
              </button>
            )}
          </div>
        ))}
        {!lines.length && <div className="label muted">{t('chat.empty', 'Say hi to the room.')}</div>}
      </div>
      {open && (
        <div className="row wrap" style={{ padding: 8 }}>
          {QUICK_CHAT.slice(0, 12).map((q) => (
            <button key={q.id} className="chip" onClick={() => sendRoom('room.chat', { quickId: q.id })}>{phrase(q.id)}</button>
          ))}
        </div>
      )}
      {open && !youngQuickOnly && (
        <form className="row" style={{ padding: 8 }} onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          sendRoom('room.chat', { body: text.trim().slice(0, 120) });
          setText('');
        }}>
          <input className="input grow" maxLength={120} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('chat.placeholder', 'Message')} aria-label={t('chat.placeholder', 'Message')} />
          <Button type="submit" icon="send" aria-label={t('common.send', 'Send')} />
        </form>
      )}
    </div>
  );
}
