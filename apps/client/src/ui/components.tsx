import { ITEMS_BY_ID } from '@inkwheel/catalog';
import { useEffect, useRef, useState, type ReactNode , useId, isValidElement, cloneElement} from 'react';
import { useTranslation } from 'react-i18next';
import { fmtNum, itemName } from '../i18n/index.js';
import { useNav } from '../stores/nav.js';

export function Icon({ name, fill, className, label, style }: { name: string; fill?: boolean; className?: string; label?: string; style?: React.CSSProperties }) {
  return (
    <span className={`icon${fill ? ' fill' : ''}${className ? ` ${className}` : ''}`} aria-hidden={label ? undefined : true} aria-label={label} role={label ? 'img' : undefined} style={style}>
      {name}
    </span>
  );
}

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'default';
  size?: 's' | 'm' | 'l' | 'xl';
  loading?: boolean;
  icon?: string;
  block?: boolean;
  reason?: string;
};

export function Button({ variant = 'default', size = 'm', loading, icon, block, reason, children, className, disabled, ...rest }: BtnProps) {
  const cls = ['btn', variant !== 'default' && variant, size !== 'm' && size, block && 'block', !children && 'icon-only', className].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} disabled={disabled || loading} title={disabled ? reason : undefined} aria-busy={loading || undefined} {...rest}>
      {loading ? <span className="spin" /> : icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
}

export function BackButton() {
  const { t } = useTranslation();
  const back = useNav((s) => s.back);
  return <Button icon="arrow_back" aria-label={t('common.back', 'Back')} onClick={back} />;
}

export function ScreenHead({ title, right, back = true }: { title: ReactNode; right?: ReactNode; back?: boolean }) {
  return (
    <header className="screen-head">
      {back && <BackButton />}
      <h1>{title}</h1>
      {right}
    </header>
  );
}

export function Screen({ title, children, right, wide, back = true, className }: { title?: ReactNode; children: ReactNode; right?: ReactNode; wide?: boolean; back?: boolean; className?: string }) {
  return (
    <div className={`screen${wide ? ' wide' : ''}${className ? ` ${className}` : ''}`}>
      <div className="screen-inner">
        {title !== undefined && <ScreenHead title={title} right={right} back={back} />}
        <div className="screen-body">{children}</div>
      </div>
    </div>
  );
}

/** Animated count on change. */
export function CurrencyPill({ kind, value, onClick }: { kind: 'coins' | 'gems' | 'tickets'; value: number; onClick?: () => void }) {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const from = shown;
    if (from === value) return;
    const t0 = performance.now();
    let raf = 0;
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 400);
      setShown(Math.round(from + (value - from) * k));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const icon = kind === 'coins' ? 'monetization_on' : kind === 'gems' ? 'diamond' : 'confirmation_number';
  const color = kind === 'coins' ? 'var(--c-coin)' : kind === 'gems' ? 'var(--c-gem)' : 'var(--c-accent)';
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag className="pill" onClick={onClick} style={{ cursor: onClick ? 'pointer' : undefined }}>
      <Icon name={icon} fill style={{ color, fontSize: 18 }} />
      <span className="mono">{fmtNum(shown)}</span>
    </Tag>
  );
}

export function Bar({ value, max, tone, label }: { value: number; max: number; tone?: 'accent' | 'good'; label?: string }) {
  const { t } = useTranslation();
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className={`bar${tone ? ` ${tone}` : ''}`} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={max} aria-label={label ?? t('common.progress', 'Progress')}>
      <i style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Ring({ value, max, children }: { value: number; max: number; children?: ReactNode }) {
  return (
    <div className="ring" style={{ ['--p' as string]: max ? value / max : 0 }}>
      <span>{children}</span>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, badges }: { tabs: { id: T; label: string }[]; value: T; onChange: (v: T) => void; badges?: Partial<Record<T, number>> }) {
  const ref = useRef<HTMLDivElement>(null);
  // A long tab row scrolls sideways: keep the chosen tab in view.
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }, [value]);
  return (
    <div className="tabs" role="tablist" ref={ref}>
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} onClick={() => onChange(t.id)}>
          {t.label}
          {!!badges?.[t.id] && <span className="badge-dot">{badges[t.id]}</span>}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)} />;
}

const SLOT_ICON: Record<string, string> = { rider: 'face', vehicle: 'directions_car', ink: 'brush', trail: 'auto_awesome', burst: 'flare', emote: 'sentiment_satisfied', pose: 'accessibility_new', frame: 'crop_square', banner: 'flag' };

/** Item art drawn from its asset colours (no baked text, no image files). */
export function ItemThumb({ id, size = 72 }: { id: string; size?: number }) {
  const it = ITEMS_BY_ID.get(id);
  const a = (it?.assets ?? {}) as Record<string, unknown>;
  const colors = (a.colors as string[] | undefined) ?? [(a.color as string) ?? '#B0BEC5', '#FFFFFF'];
  return (
    <div className="thumb" style={{ width: size, height: size, background: `radial-gradient(circle at 50% 40%, ${colors[1] ?? '#fff'} 0%, ${colors[0]} 70%)` }}>
      <Icon name={SLOT_ICON[it?.slot ?? 'rider'] ?? 'star'} fill style={{ fontSize: size * 0.5, color: '#181C1B', opacity: 0.8 }} />
    </div>
  );
}

export function ItemCard({ id, owned, equipped, isNew, locked, selected, price, onClick }: { id: string; owned?: boolean; equipped?: boolean; isNew?: boolean; locked?: boolean; selected?: boolean; price?: ReactNode; onClick?: () => void }) {
  const it = ITEMS_BY_ID.get(id);
  return (
    <button type="button" className={`item r-${it?.rarity ?? 'common'}${selected ? ' selected' : ''}${locked ? ' locked' : ''}`} onClick={onClick} aria-pressed={selected}>
      <ItemThumb id={id} />
      <span className="name">{itemName(it?.name)}</span>
      {price}
      {equipped && <Icon name="check_circle" fill className="tick" />}
      {isNew && <span className="new chip" style={{ background: 'var(--c-accent)', color: '#fff' }}>NEW</span>}
      {!owned && locked && <Icon name="lock" className="tick" />}
    </button>
  );
}

export function Avatar({ name, color = '#004F45', level, size = 40 }: { name: string; color?: string; level?: number; size?: number }) {
  return (
    <span className="avatar" style={{ background: color, width: size, height: size, fontSize: size * 0.4 }}>
      {name.slice(0, 1).toUpperCase()}
      {level !== undefined && <span className="lvl">{level}</span>}
    </span>
  );
}

export function NamePlate({ name, isBot, clanTag, league }: { name: string; isBot?: boolean; clanTag?: string | null; league?: string | null }) {
  const { t } = useTranslation();
  return (
    <span className="row" style={{ gap: 6, minWidth: 0 }}>
      {clanTag && <span className="chip">[{clanTag}]</span>}
      <span className="title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
      {isBot && <span className="ai-tag">{t('common.ai', 'AI')}</span>}
      {league && <span className="chip">{t(`league.${league}`, league)}</span>}
    </span>
  );
}

export function Skeleton({ kind = 'line', n = 3 }: { kind?: 'line' | 'card' | 'grid'; n?: number }) {
  if (kind === 'grid')
    return (
      <div className="grid items">
        {Array.from({ length: n * 3 }, (_, i) => (
          <div key={i} className="skel" style={{ height: 120 }} />
        ))}
      </div>
    );
  return (
    <div className="col" aria-busy="true">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="skel" style={{ height: kind === 'card' ? 96 : 20 }} />
      ))}
    </div>
  );
}

export function EmptyState({ icon = 'inbox', title, body, action }: { icon?: string; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} />
      <div className="title">{title}</div>
      {body && <div className="body">{body}</div>}
      {action}
    </div>
  );
}

export function ErrorInline({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="error-inline" role="alert">
      <Icon name="error" />
      <span className="grow">{message}</span>
      {onRetry && (
        <Button size="s" onClick={onRetry}>
          {t('common.retry', 'Retry')}
        </Button>
      )}
    </div>
  );
}

/** Short (s) or long (d h m) countdown to a time. */
export function Countdown({ to, long }: { to: string | number | Date; long?: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), long ? 30_000 : 1000);
    return () => clearInterval(id);
  }, [long]);
  const left = Math.max(0, new Date(to).getTime() - now);
  if (!long) return <span className="mono">{Math.ceil(left / 1000)}s</span>;
  const d = Math.floor(left / 86400000);
  const h = Math.floor((left % 86400000) / 3600000);
  const m = Math.floor((left % 3600000) / 60000);
  return <span className="mono">{d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`}</span>;
}

export function CodeField({ value, onChange, length = 6 }: { value: string; onChange: (v: string) => void; length?: number }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const chars = value.padEnd(length, ' ').slice(0, length).split('');
  return (
    <div className="code-field" onPaste={(e) => {
      const txt = e.clipboardData.getData('text').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, length);
      if (txt) {
        e.preventDefault();
        onChange(txt);
      }
    }}>
      {chars.map((c, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          value={c.trim()}
          maxLength={1}
          inputMode="text"
          autoCapitalize="characters"
          aria-label={`${i + 1}`}
          onChange={(e) => {
            const ch = e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(-1);
            const next = chars.slice();
            next[i] = ch || ' ';
            onChange(next.join('').trimEnd());
            if (ch && i < length - 1) refs.current[i + 1]?.focus();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !chars[i]?.trim() && i > 0) refs.current[i - 1]?.focus();
          }}
        />
      ))}
    </div>
  );
}

/** A labelled form control: the label is tied to the control, so screen readers announce it. */
export function Field({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const control = isValidElement<{ id?: string }>(children) ? cloneElement(children, { id: children.props.id ?? id }) : children;
  return (
    <div className="field">
      <label htmlFor={isValidElement<{ id?: string }>(children) ? (children.props.id ?? id) : undefined}>{label}</label>
      {control}
    </div>
  );
}

export function Confetti() {
  const colors = ['#FC5929', '#004F45', '#F59E0B', '#0284C7', '#A855F7', '#16A34A'];
  return (
    <div className="confetti" aria-hidden>
      {Array.from({ length: 60 }, (_, i) => (
        <i key={i} style={{ left: `${(i * 37) % 100}%`, background: colors[i % colors.length], animationDelay: `${(i % 12) * 0.08}s`, transform: `rotate(${i * 23}deg)` }} />
      ))}
    </div>
  );
}
