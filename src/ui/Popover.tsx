import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';

const MARGIN = 8;
const MOBILE_MAX = 640;

export interface PopoverPlacement {
  left: number;
  top?: number;
  bottom?: number;
  width?: number;
  maxHeight: number;
}

/** Keeps a popover fully inside the viewport: flips above the anchor if needed, clamps horizontally, scrolls when tall, and becomes a bottom sheet on narrow screens. */
export function placePopover(
  anchor: { left: number; right: number; top: number; bottom: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
): PopoverPlacement {
  if (viewport.width <= MOBILE_MAX) {
    return { left: MARGIN, width: viewport.width - MARGIN * 2, bottom: MARGIN, maxHeight: Math.round(viewport.height * 0.7) };
  }
  const width = Math.min(size.width, viewport.width - MARGIN * 2);
  const left = Math.max(MARGIN, Math.min(anchor.right - width, viewport.width - width - MARGIN));
  const below = viewport.height - anchor.bottom - MARGIN * 2;
  const above = anchor.top - MARGIN * 2;
  if (size.height <= below || below >= above) {
    return { left, top: anchor.bottom + MARGIN, maxHeight: Math.max(120, below) };
  }
  return { left, bottom: viewport.height - anchor.top + MARGIN, maxHeight: Math.max(120, above) };
}

/** Calls `onClose` on Escape and, unless `keepOpen`, on a press outside `ref` (the buttons that toggle it don't count). */
function useDismiss(ref: React.RefObject<HTMLElement | null>, onClose: () => void, keepOpen = false) {
  useEffect(() => {
    const onDown = (e: Event) => {
      const t = e.target as Element | null;
      if (!keepOpen && t && !ref.current?.contains(t) && !t.closest?.('.bar, .capture-btn, [role="dialog"]')) onClose();
    };
    // Escape closes a dialog opened from here first.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[aria-modal="true"]')) onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [ref, onClose, keepOpen]);
}

/** Tile for File, Settings, Help and Capture: covers the screen on phones, floats beside the work on wide screens. */
export function HeaderTile({ onClose, className = '', children, label, title = label, detail, keepOpen }: {
  onClose: () => void;
  className?: string;
  children: ReactNode;
  label: string;
  /** Heading, when it is not the label. */
  title?: string;
  /** Beside the heading. */
  detail?: ReactNode;
  /** Only its close button and Escape close it, so a stray tap can't lose work in it. */
  keepOpen?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose, keepOpen);
  return (
    <div ref={ref} role="group" aria-label={label} className={`panel header-tile ${className}`}>
      <div className="tutorial-heading"><h2>{title}</h2>{detail}
        <button className="secondary icon-btn" aria-label={`Close ${label}`} onClick={onClose}><Icon name="close" /></button></div>
      {children}
    </div>
  );
}

/** Short list of buttons that drops from the header's ⋯ button. */
export function HeaderMenu({ onClose, label, children }: { onClose: () => void; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose);
  return <div ref={ref} role="group" aria-label={label} className="header-menu panel">{children}</div>;
}

/** Short sheet over the work: from the bottom on phones, at the right on wide screens. A tap outside or Escape closes it. */
export function Sheet({ label, className = '', onClose, children }: { label: string; className?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      // A tutorial or a sound picker on top takes the keyboard first.
      if (document.querySelector('.tutorial-overlay, .sound-picker')) return;
      if (event.key === 'Escape') { closeRef.current(); return; }
      if (event.key !== 'Tab' || !ref.current) return;
      const controls = [...ref.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled])')];
      const [first, last] = [controls[0], controls.at(-1)];
      const inside = ref.current.contains(document.activeElement) && document.activeElement !== ref.current;
      if (event.shiftKey && (!inside || document.activeElement === first)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (!inside || document.activeElement === last)) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <section className={`sheet panel ${className}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={ref}>
        <div className="sheet-heading"><h2>{label}</h2>
          <button className="secondary icon-btn" aria-label={`Close ${label}`} onClick={onClose}><Icon name="close" /></button></div>
        {children}
      </section>
    </>
  );
}
