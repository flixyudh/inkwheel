import type { ClanDto } from '@inkwheel/proto';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtNum } from '../i18n/index.js';
import { patch, post } from '../net/api.js';
import { refresh, useApi } from '../net/hooks.js';
import { refreshMe } from '../app/boot.js';
import { useNav } from '../stores/nav.js';
import { useSession } from '../stores/session.js';
import { useUi } from '../stores/ui.js';
import { Avatar, Bar, Button, EmptyState, Field, Icon, Screen, Skeleton, Tabs } from '../ui/components.js';
import { openReport } from '../modals/dialogs.js';

const EMBLEM_COLORS = ['#004F45', '#FC5929', '#F59E0B', '#0284C7', '#16A34A', '#A855F7', '#E11D48', '#0D9488', '#6B7280', '#181C1B', '#B07A4A', '#4FB3BF', '#FF6FB5', '#C9A227', '#2E86DE', '#D35400'];
const SYMBOLS = ['star', 'bolt', 'favorite', 'pets', 'rocket', 'local_fire_department', 'eco', 'water_drop', 'diamond', 'shield', 'flag', 'brush', 'palette', 'sports_score', 'emoji_events', 'auto_awesome', 'cruelty_free', 'sunny', 'nightlight', 'cloud', 'ac_unit', 'spa', 'anchor', 'castle', 'sailing', 'forest', 'landscape', 'wb_twilight', 'toys', 'sports_motorsports', 'directions_car', 'tire_repair'];

export function Emblem({ e, size = 48 }: { e: ClanDto['emblem']; size?: number }) {
  return (
    <span className="emblem" style={{ width: size, height: size, background: EMBLEM_COLORS[e.color], borderRadius: e.shape % 2 ? '50%' : 12 }}>
      <Icon name={SYMBOLS[e.symbol] ?? 'star'} fill style={{ color: '#fff', fontSize: size * 0.55 }} />
    </span>
  );
}

/** Your clan (members, weekly goal, roles) or, with none, search and create. */
export default function Clan({ params }: { params: Record<string, string> }) {
  const { t } = useTranslation();
  const me = useSession((s) => s.me)!;
  const id = params.id ?? me.clan?.id;
  if (!id) return <ClanBrowse />;
  return <ClanView id={id} mine={id === me.clan?.id} key={id} title={t('clan.title', 'Clan')} />;
}

function ClanView({ id, mine, title }: { id: string; mine: boolean; title: string }) {
  const { t } = useTranslation();
  const me = useSession((s) => s.me)!;
  const q = useApi<ClanDto>(`/v1/clans/${id}`);
  const c = q.data;
  const act = async (path: string, body: unknown = {}) => {
    try {
      await post(path, body);
      refresh(`/v1/clans/${id}`);
      await refreshMe();
    } catch (e) {
      useUi.getState().toast({ text: (e as Error).message });
    }
  };
  if (!c) return <Screen title={title}><Skeleton kind="card" n={3} /></Screen>;
  const nextTier = c.weeklyGoal.tiers.find((x) => x > c.weeklyPoints) ?? c.weeklyGoal.tiers.at(-1) ?? 1;
  const officer = c.myRole === 'leader' || c.myRole === 'officer';
  return (
    <Screen title={`${c.name} [${c.tag}]`} right={!mine ? <Button size="s" icon="flag" aria-label={t('report.title', 'Report')} onClick={() => openReport({ type: 'clan', id: c.id, name: c.name })} /> : undefined}>
      <div className="card pad row">
        <Emblem e={c.emblem} size={64} />
        <span className="col tight grow">
          <span className="label muted">{t('clan.level', { n: c.level, defaultValue: 'Clan level {{n}}' })} · {c.memberCount}/30 · {t(`clan.rule.${c.joinRule}`, c.joinRule)}</span>
          <span className="body">{c.description}</span>
        </span>
      </div>
      <div className="card pad col">
        <span className="title">{t('clan.weeklyGoal', 'Weekly clan goal')}</span>
        <Bar value={c.weeklyPoints} max={nextTier} tone="accent" />
        <span className="label muted">{fmtNum(c.weeklyPoints)} / {fmtNum(nextTier)} · {t('clan.tiers', { n: c.weeklyGoal.tiers.filter((x) => c.weeklyPoints >= x).length, total: c.weeklyGoal.tiers.length, defaultValue: 'Tier {{n}} of {{total}}' })}</span>
      </div>
      {mine && <Button icon="chat" onClick={() => useNav.getState().push(`/chat/${encodeURIComponent(`clan:${c.id}`)}`)}>{t('chat.clan', 'Clan chat')}</Button>}
      {officer && c.pending.length > 0 && (
        <div className="list">
          <div className="li title">{t('clan.requests', 'Join requests')}</div>
          {c.pending.map((p) => (
            <div key={p.id} className="li">
              <Avatar name={p.displayName} level={p.level} />
              <span className="grow">{p.displayName}</span>
              <Button size="s" variant="primary" onClick={() => void act(`/v1/clans/${c.id}/requests/${p.id}/accept`)}>{t('social.accept', 'Accept')}</Button>
              <Button size="s" onClick={() => void act(`/v1/clans/${c.id}/requests/${p.id}/decline`)}>{t('social.decline', 'Decline')}</Button>
            </div>
          ))}
        </div>
      )}
      <div className="list">
        {[...c.members].sort((a, b) => b.weeklyPoints - a.weeklyPoints).map((m) => (
          <div key={m.id} className="li">
            <Avatar name={m.displayName} level={m.level} />
            <span className="col tight grow">
              <button className="title" style={{ background: 'none', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer' }} onClick={() => useNav.getState().push(`/player/${m.id}`)}>{m.displayName}</button>
              <span className="label muted">{t(`clan.role.${m.role}`, m.role)} · {fmtNum(m.weeklyPoints)} {t('clan.pts', 'pts this week')}</span>
            </span>
            {c.myRole === 'leader' && m.id !== me.id && (
              <select className="input" aria-label={t('clan.setRole', 'Role')} value="" onChange={(e) => {
                const v = e.target.value;
                if (v === 'kick') void act(`/v1/clans/${c.id}/members/${m.id}/kick`);
                else if (v) void act(`/v1/clans/${c.id}/members/${m.id}/role`, { role: v });
              }}>
                <option value="">⋯</option>
                <option value="officer">{t('clan.makeOfficer', 'Make officer')}</option>
                <option value="member">{t('clan.makeMember', 'Make member')}</option>
                <option value="leader">{t('clan.makeLeader', 'Hand over leader')}</option>
                <option value="kick">{t('clan.kick', 'Remove from clan')}</option>
              </select>
            )}
            {c.myRole === 'officer' && m.role === 'member' && <Button size="s" variant="ghost" icon="person_remove" aria-label={t('clan.kick', 'Remove from clan')} onClick={() => void act(`/v1/clans/${c.id}/members/${m.id}/kick`)} />}
          </div>
        ))}
      </div>
      {mine ? (
        <div className="actions">
          {c.myRole === 'leader' && <Button icon="edit" onClick={() => openClanForm(c)}>{t('clan.edit', 'Edit clan')}</Button>}
          <Button variant="danger" onClick={() => useUi.getState().open({ title: t('clan.leaveQ', 'Leave the clan?'), cancel: { label: t('common.cancel', 'Cancel') }, confirm: { label: t('clan.leave', 'Leave'), danger: true, run: () => void act(`/v1/clans/${c.id}/leave`).then(() => useNav.getState().reset('/social')) } })}>{t('clan.leave', 'Leave')}</Button>
        </div>
      ) : (
        !me.clan && <Button variant="primary" block disabled={me.level < c.minLevel} reason={t('clan.minLevel', { n: c.minLevel, defaultValue: 'Needs level {{n}}' })} onClick={() => void act(`/v1/clans/${c.id}/join`)}>{c.joinRule === 'open' ? t('clan.join', 'Join') : t('clan.ask', 'Ask to join')}</Button>
      )}
    </Screen>
  );
}

function ClanBrowse() {
  const { t } = useTranslation();
  const me = useSession((s) => s.me)!;
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'find' | 'make'>('find');
  const list = useApi<{ items: (Pick<ClanDto, 'id' | 'name' | 'tag' | 'emblem' | 'level' | 'memberCount' | 'joinRule' | 'minLevel'>)[] }>(`/v1/clans/search${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  if (me.level < 10) return <Screen title={t('clan.title', 'Clan')}><EmptyState icon="shield" title={t('clan.level10', 'Clans open at level 10')} /></Screen>;
  return (
    <Screen title={t('clan.title', 'Clan')}>
      <Tabs tabs={[{ id: 'find', label: t('clan.findTab', 'Find') }, { id: 'make', label: t('clan.makeTab', 'Make one') }]} value={tab} onChange={setTab} />
      {tab === 'find' ? (
        <>
          <input className="input" aria-label={t('clan.search', 'Search by name or tag')} placeholder={t('clan.search', 'Search by name or tag')} value={q} onChange={(e) => setQ(e.target.value)} maxLength={20} />
          <div className="list">
            {(list.data?.items ?? []).map((c) => (
              <button key={c.id} className="li click" onClick={() => useNav.getState().push(`/clan/${c.id}`)}>
                <Emblem e={c.emblem} size={40} />
                <span className="col tight grow" style={{ textAlign: 'left' }}>
                  <span className="title">{c.name} [{c.tag}]</span>
                  <span className="label muted">{t('clan.level', { n: c.level, defaultValue: 'Clan level {{n}}' })} · {c.memberCount}/30 · {t(`clan.rule.${c.joinRule}`, c.joinRule)}</span>
                </span>
                <Icon name="chevron_right" />
              </button>
            ))}
            {list.data && !list.data.items.length && <div className="li label muted">{t('clan.none', 'No clans found')}</div>}
          </div>
        </>
      ) : (
        <ClanForm />
      )}
    </Screen>
  );
}

function openClanForm(c: ClanDto): void {
  useUi.getState().open({ title: c.name, content: (close) => <ClanForm existing={c} onDone={close} /> });
}

function ClanForm({ existing, onDone }: { existing?: ClanDto; onDone?: () => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState({
    name: existing?.name ?? '',
    tag: existing?.tag ?? '',
    description: existing?.description ?? '',
    emblem: existing?.emblem ?? { shape: 0, symbol: 0, color: 0 },
    joinRule: existing?.joinRule ?? ('open' as ClanDto['joinRule']),
    minLevel: existing?.minLevel ?? 10,
  });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      if (existing) await patch(`/v1/clans/${existing.id}`, f);
      else await post('/v1/clans', f, true);
      await refreshMe();
      refresh('/v1/clans');
      onDone?.();
      if (!existing) useNav.getState().replace('/clan');
    } catch (e) {
      useUi.getState().toast({ text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="col">
      <div className="center"><Emblem e={f.emblem} size={72} /></div>
      <div className="row wrap center">
        {EMBLEM_COLORS.map((c, i) => <button key={c} aria-label={`colour ${i + 1}`} onClick={() => setF({ ...f, emblem: { ...f.emblem, color: i } })} style={{ width: 28, height: 28, borderRadius: 8, background: c, border: f.emblem.color === i ? '3px solid var(--c-ink)' : '1px solid var(--c-ink)' }} />)}
      </div>
      <div className="row wrap center">
        {SYMBOLS.slice(0, 16).map((s, i) => <button key={s} className="btn s icon-only" aria-pressed={f.emblem.symbol === i} onClick={() => setF({ ...f, emblem: { ...f.emblem, symbol: i } })}><Icon name={s} fill={f.emblem.symbol === i} /></button>)}
        <button className="btn s" onClick={() => setF({ ...f, emblem: { ...f.emblem, shape: (f.emblem.shape + 1) % 2 } })}>{t('clan.shape', 'Shape')}</button>
      </div>
      {!existing && (
        <>
          <Field label={t('clan.name', 'Name (3 to 20)')}><input className="input" maxLength={20} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label={t('clan.tag', 'Tag (2 to 4 letters)')}><input className="input mono" maxLength={4} value={f.tag} onChange={(e) => setF({ ...f, tag: e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase() })} /></Field>
        </>
      )}
      <Field label={t('clan.desc', 'Description')}><textarea className="input" maxLength={200} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <Field label={t('clan.joinRule', 'Who can join')}>
        <select className="input" value={f.joinRule} onChange={(e) => setF({ ...f, joinRule: e.target.value as ClanDto['joinRule'] })}>
          <option value="open">{t('clan.rule.open', 'Anyone')}</option>
          <option value="request">{t('clan.rule.request', 'By request')}</option>
          <option value="invite">{t('clan.rule.invite', 'Invite only')}</option>
        </select>
      </Field>
      <Field label={t('clan.minLevelLabel', 'Minimum level')}><input className="input" type="number" min={10} max={50} value={f.minLevel} onChange={(e) => setF({ ...f, minLevel: Math.max(10, Math.min(50, Number(e.target.value) || 10)) })} /></Field>
      <Button variant="primary" loading={busy} disabled={!existing && (f.name.trim().length < 3 || f.tag.length < 2)} onClick={() => void save()}>{existing ? t('common.save', 'Save') : t('clan.create', 'Make clan')}</Button>
    </div>
  );
}
