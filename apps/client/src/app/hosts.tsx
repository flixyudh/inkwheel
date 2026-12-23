import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/components.js';
import { useUi } from '../stores/ui.js';
import { usePopups } from '../stores/popups.js';
import { POPUPS } from '../popups/registry.js';

export function ToastHost() {
  const toasts = useUi((s) => s.toasts);
  const drop = useUi((s) => s.dropToast);
  const t0 = toasts[0];
  useEffect(() => {
    if (!t0) return;
    const id = setTimeout(() => drop(t0.id), 3000);
    return () => clearTimeout(id);
  }, [t0, drop]);
  if (!t0) return null;
  return createPortal(
    <div className={`toast ${t0.kind ?? ''}`} role="status" onClick={() => (t0.onTap?.(), drop(t0.id))}>
      <span className="body grow">{t0.text}</span>
      {t0.action && (
        <Button size="s" variant="primary" onClick={(e) => (e.stopPropagation(), t0.action!.run(), drop(t0.id))}>
          {t0.action.label}
        </Button>
      )}
    </div>,
    document.getElementById('layer-toast')!,
  );
}

/** Dialogs trap focus, close on Esc only when not destructive, and restore focus to the opener. */
export function DialogHost() {
  const dialogs = useUi((s) => s.dialogs);
  const close = useUi((s) => s.close);
  const { t } = useTranslation();
  const d = dialogs[dialogs.length - 1];
  const ref = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    if (!d) return;
    opener.current = document.activeElement;
    const el = ref.current;
    el?.querySelector<HTMLElement>('button, input, select, textarea')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !d.destructive) {
        e.stopPropagation();
        d.cancel?.run?.();
        close(d.id);
      }
      if (e.key === 'Tab' && el) {
        const f = [...el.querySelectorAll<HTMLElement>('button:not([disabled]), input, select, textarea, [tabindex="0"]')];
        if (!f.length) return;
        const first = f[0]!;
        const last = f[f.length - 1]!;
        if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus());
        else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      (opener.current as HTMLElement | null)?.focus?.();
    };
  }, [d, close]);
  if (!d) return null;
  const done = () => close(d.id);
  return createPortal(
    <div className="scrim" onClick={(e) => e.target === e.currentTarget && !d.destructive && (d.cancel?.run?.(), done())}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={`dlg-${d.id}`} ref={ref}>
        <button type="button" className="dialog-x" aria-label={t('common.close', 'Close')} onClick={() => (d.cancel?.run?.(), done())}>
          <span aria-hidden="true">✕</span>
        </button>
        <h2 id={`dlg-${d.id}`}>{d.title}</h2>
        {d.body && <div className="body">{d.body}</div>}
        {d.content?.(done)}
        {(d.cancel || d.confirm) && (
          <div className="actions">
            {d.cancel && (
              <Button onClick={() => (d.cancel!.run?.(), done())}>{d.cancel.label || t('common.cancel', 'Cancel')}</Button>
            )}
            {d.confirm && (
              <Button
                variant={d.confirm.danger ? 'danger' : 'primary'}
                onClick={async () => {
                  await d.confirm!.run();
                  done();
                }}
              >
                {d.confirm.label}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>,
    document.getElementById('layer-dialog')!,
  );
}

export function PopupHost() {
  const { t } = useTranslation();
  const showing = usePopups((s) => s.showing);
  const dismiss = usePopups((s) => s.dismiss);
  if (!showing) return null;
  const def = POPUPS[showing.kind];
  if (!def) {
    queueMicrotask(() => dismiss(showing.id, 'expired'));
    return null;
  }
  const C = def.component;
  return createPortal(
    <div className="scrim">
      <div className="dialog" role="dialog" aria-modal="true">
        <button type="button" className="dialog-x" aria-label={t('common.close', 'Close')} onClick={() => dismiss(showing.id, 'x')}>
          <span aria-hidden="true">✕</span>
        </button>
        <C payload={showing.payload} close={(reason: 'x' | 'action') => dismiss(showing.id, reason)} />
      </div>
    </div>,
    document.getElementById(showing.priority === 0 ? 'layer-system' : 'layer-dialog')!,
  );
}
