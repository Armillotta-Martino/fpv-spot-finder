// A bottom sheet with three heights on phones (peek, half, full), dragged by its handle, like a
// maps app. On desktop it is a card on the left. Tells the parent how much of the map it covers.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../strings';
import { Icon } from './Icon';

export type Snap = 'peek' | 'half' | 'full';

interface Props {
  label: string;
  snap: Snap;
  peek: number;
  onSnap(s: Snap): void;
  onClose(): void;
  onCover(px: { bottom: number; left: number }): void;
  children: ReactNode;
}

export const isDesktop = () => window.matchMedia('(min-width: 900px)').matches;
const viewH = () => window.visualViewport?.height || window.innerHeight;

export function Sheet({ label, snap, peek, onSnap, onClose, onCover, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; h: number; moved: boolean } | null>(null);
  const [vh, setVh] = useState(viewH());
  const [desk, setDesk] = useState(isDesktop());
  const [live, setLive] = useState<number | null>(null);

  useEffect(() => {
    const on = () => {
      setVh(viewH());
      setDesk(isDesktop());
    };
    window.addEventListener('resize', on);
    window.visualViewport?.addEventListener('resize', on);
    return () => {
      window.removeEventListener('resize', on);
      window.visualViewport?.removeEventListener('resize', on);
    };
  }, []);

  const heightOf = useCallback(
    (s: Snap) => (s === 'peek' ? Math.min(peek, vh * 0.6) : s === 'half' ? Math.max(Math.min(peek, vh * 0.6), Math.round(vh * 0.55)) : vh - 60),
    [peek, vh],
  );
  const h = live ?? heightOf(snap);

  useLayoutEffect(() => {
    if (desk) onCover({ bottom: 0, left: 420 });
    else onCover({ bottom: heightOf(snap), left: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap, desk, heightOf]);

  useEffect(() => {
    if (snap !== 'full' && bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [snap]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  const down = (e: React.PointerEvent) => {
    if (desk || e.button > 0) return;
    drag.current = { y: e.clientY, h, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dy = d.y - e.clientY;
    if (Math.abs(dy) > 6) d.moved = true;
    if (d.moved) setLive(Math.max(80, Math.min(vh - 60, d.h + dy)));
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) {
      // a tap on the handle steps up, and from full back to peek
      onSnap(snap === 'peek' ? 'half' : snap === 'half' ? 'full' : 'peek');
      setLive(null);
      return;
    }
    const cur = live ?? d.h;
    setLive(null);
    if (cur < heightOf('peek') * 0.6) return onClose();
    const options: Snap[] = ['peek', 'half', 'full'];
    let best: Snap = 'peek';
    for (const o of options) if (Math.abs(heightOf(o) - cur) < Math.abs(heightOf(best) - cur)) best = o;
    onSnap(best);
  };

  return (
    <section ref={ref} className={'sheet' + (live != null ? ' dragging' : '')} style={{ height: desk ? undefined : h }} aria-label={label} role="dialog" aria-modal="false" data-snap={snap}>
      <button
        type="button"
        className="grab"
        aria-label={snap === 'full' ? 'Make smaller' : 'Show more'}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      />
      <button type="button" className="iconbtn closex" style={{ boxShadow: 'none' }} onClick={onClose} aria-label={t.close}>
        <Icon name="close" />
      </button>
      <div className="body" ref={bodyRef} onScroll={(e) => snap === 'peek' && !desk && (e.currentTarget as HTMLElement).scrollTop > 8 && onSnap('half')}>
        {children}
      </div>
    </section>
  );
}
