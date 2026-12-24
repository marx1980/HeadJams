// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSpaceBar } from './useSpaceBar';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Screen({ onPress, enabled, modal }: { onPress: () => void; enabled?: boolean; modal?: boolean }) {
  useSpaceBar(onPress, enabled);
  return (
    <div {...(modal ? { 'aria-modal': true } : {})}>
      <button>Step</button><input type="text" /><input type="range" /><select /><input type="checkbox" />
      <div role="button" tabIndex={0} onKeyDown={(event) => { if (event.key === ' ') event.preventDefault(); }} />
    </div>
  );
}

describe('Space', () => {
  let root: Root;
  const container = document.createElement('div');
  const onPress = vi.fn();
  const show = (props: { enabled?: boolean; modal?: boolean } = {}) => {
    document.body.append(container);
    act(() => { root = createRoot(container); root.render(<Screen onPress={onPress} {...props} />); });
  };
  const press = (target: EventTarget, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const find = (selector: string) => container.querySelector(selector)!;
  afterEach(() => { act(() => root.unmount()); onPress.mockReset(); });

  it('plays from anywhere on the page, once per press', () => {
    show();
    expect(press(document.body)).toBe(true); // and the page does not scroll
    press(document.body, { repeat: true });
    expect(onPress).toHaveBeenCalledTimes(1);
    press(find('input[type=range]'));
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it('types and picks where it has its own use', () => {
    show();
    for (const selector of ['input[type=text]', 'select', 'input[type=checkbox]', '[role=button]']) press(find(selector));
    press(document.body, { ctrlKey: true });
    expect(onPress).not.toHaveBeenCalled();
  });

  it('presses a button reached with the keyboard, and plays after a click on one', () => {
    show();
    const step = find('button');
    expect(press(step)).toBe(false);
    expect(onPress).not.toHaveBeenCalled();
    step.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(press(step)).toBe(true);
    const up = new KeyboardEvent('keyup', { code: 'Space', bubbles: true, cancelable: true });
    step.dispatchEvent(up);
    expect(up.defaultPrevented).toBe(true); // the step is not pressed as well
    expect(onPress).toHaveBeenCalledTimes(1);
    press(step, { code: 'ArrowRight', key: 'ArrowRight' });
    expect(press(step)).toBe(false);
  });

  it('is off while capturing and under a dialog', () => {
    show({ enabled: false });
    press(document.body);
    act(() => root.unmount());
    show({ modal: true });
    press(document.body);
    expect(onPress).not.toHaveBeenCalled();
  });
});
