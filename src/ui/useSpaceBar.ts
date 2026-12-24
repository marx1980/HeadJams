import { useEffect, useRef } from 'react';

/** Where Space types or picks something, whoever put the focus there. */
const OWN_USE = 'textarea, select, input:not([type="range"]), [contenteditable="true"]';
/** What Space presses for someone who got there with the keyboard. After a click it is free for the music. */
const PRESSED = 'button, a[href], summary, [role="button"], [role="tab"]';

/** Space starts and stops the music, unless it has another use where the focus is. */
export function useSpaceBar(onPress: () => void, enabled = true): void {
  const press = useRef(onPress);
  press.current = onPress;
  useEffect(() => {
    if (!enabled) return;
    let clicked = false;
    let held = false;
    const onPointer = () => { clicked = true; };
    const onDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space') { clicked = false; return; }
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const target = event.target instanceof Element ? event.target : undefined;
      if (target?.closest(OWN_USE) || (!clicked && target?.closest(PRESSED)) || document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      held = true;
      if (!event.repeat) press.current();
    };
    // A focused button is pressed when the key comes up.
    const onUp = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || !held) return;
      held = false;
      event.preventDefault();
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [enabled]);
}
