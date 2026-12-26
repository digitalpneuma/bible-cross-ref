const CLICK_SLOP = 8;
const CLICK_WHEEL_NOISE = 4; // CSS-pixel deltas only; intentional zoom stays free.

type Point = { clientX: number; clientY: number };

/** Immediate selection, independent of hover caches, render frames or camera motion. */
export function installDotSelection<T>(
  element: EventTarget,
  pick: (point: Point) => T | null,
  select: (item: T) => void,
): () => void {
  let press: (Point & { pointerId: number; item: T | null; dragged: boolean; mouse: boolean }) | null = null;
  let lastMouseClick = -Infinity;
  const down = (raw: Event) => {
    const event = raw as PointerEvent;
    if (event.isPrimary === false || event.button !== 0) { press = null; return; }
    press = {
      clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId,
      item: pick(event), dragged: false, mouse: event.pointerType === 'mouse',
    };
  };
  const move = (raw: Event) => {
    const event = raw as PointerEvent;
    if (!press || event.pointerId !== press.pointerId) return;
    if (Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > CLICK_SLOP) press.dragged = true;
    // Don't let a small wobble rotate the camera or invalidate the library's click.
    if (press.item !== null && !press.dragged) event.stopImmediatePropagation();
  };
  const up = (raw: Event) => {
    const event = raw as PointerEvent;
    if (!press || event.pointerId !== press.pointerId) return;
    const start = press;
    press = null;
    if (start.dragged || Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > CLICK_SLOP) return;
    const item = start.item ?? pick(event);
    if (item === null) return;
    if (start.mouse) lastMouseClick = performance.now();
    select(item);
  };
  const cancel = () => { press = null; };
  const wheel = (raw: Event) => {
    const event = raw as WheelEvent;
    const duringMouseClick = (press?.mouse && press.item !== null && !press.dragged)
      || performance.now() - lastMouseClick < 120;
    const tiny = event.deltaMode === 0 && Math.abs(event.deltaX) + Math.abs(event.deltaY) <= CLICK_WHEEL_NOISE;
    if (duringMouseClick && tiny && !event.ctrlKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else if (press) {
      // A real wheel/pinch gesture is navigation, not a dot click.
      press = null;
    }
  };
  const handlers = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: cancel, wheel };
  for (const [event, handler] of Object.entries(handlers)) {
    element.addEventListener(event, handler, { capture: true, passive: false });
  }
  return () => {
    for (const [event, handler] of Object.entries(handlers)) element.removeEventListener(event, handler, { capture: true });
    press = null;
  };
}
