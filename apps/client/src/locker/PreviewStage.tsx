import type { Loadout } from '@inkwheel/proto';
import type { CatalogItem } from '@inkwheel/catalog';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { itemName } from '../i18n/index.js';
import { ItemArt } from './art.js';
import { Stage } from './stage.js';

/** Frame and banner are profile decorations, not 3D: they are shown on a profile card instead of a turntable. */
const CARD_SLOTS = new Set(['frame', 'banner']);

/** The live preview pane: a turntable you can drag, the item's effect looping on it, and a profile card for frames and banners. */
export function PreviewStage({ item, loadout }: { item: CatalogItem | null; loadout: Partial<Loadout> }) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | null>(null);
  const [failed, setFailed] = useState(false);
  const isCard = !!item && CARD_SLOTS.has(item.slot);

  useEffect(() => {
    if (!canvas.current) return;
    try {
      stage.current = new Stage(canvas.current);
    } catch {
      setFailed(true);
    }
    return () => {
      stage.current?.dispose();
      stage.current = null;
    };
  }, []);

  useEffect(() => {
    stage.current?.show(item, loadout);
    stage.current?.setPaused(isCard);
  }, [item, loadout, isCard]);

  const banner = item?.slot === 'banner' ? item.id : loadout.banner;
  const frame = item?.slot === 'frame' ? item.id : loadout.frame;
  return (
    <div className="stage-view" data-slot={item?.slot ?? ''}>
      <canvas ref={canvas} className="stage-canvas" tabIndex={0} aria-label={t('locker.stageLabel', 'Preview: drag to turn the model')} style={{ visibility: isCard || failed ? 'hidden' : 'visible' }} />
      {failed && item && !isCard && <div className="stage-fallback"><ItemArt id={item.id} size={200} /></div>}
      {item?.slot === 'emote' && (
        <div className="emote-float" key={item.id} aria-hidden>
          <ItemArt id={item.id} size={76} />
        </div>
      )}
      {isCard && item && (
        <div className="profile-mock" key={item.id}>
          <div className="pm-banner">{banner && <ItemArt id={banner} size={280} />}</div>
          <div className="pm-avatar">{frame ? <ItemArt id={frame} size={150} /> : null}</div>
          <div className="pm-name">{itemName(item.name)}</div>
        </div>
      )}
      {!isCard && <span className="stage-hint">{t('locker.dragHint', 'Drag to turn')}</span>}
    </div>
  );
}
