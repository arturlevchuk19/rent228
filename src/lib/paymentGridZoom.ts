type Gesture = Event & { scale: number; clientX: number; clientY: number };

// Scale the scrollport as a unit so the browser can keep its sticky column in sync.
export function attachGridZoom(viewport: HTMLElement, scale: { current: number }) {
  const frame = viewport.parentElement!;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (n: number) => Math.min(1.8, Math.max(0.2, n));
  let target = scale.current;
  let x = 0, y = 0, animation = 0, last = 0;
  let pinch: { distance: number; start: number } | undefined;
  let gestureStart = 0;

  const apply = (next: number) => {
    const delta = 1 / scale.current - 1 / next;
    const left = viewport.scrollLeft + x * delta;
    const top = viewport.scrollTop + y * delta;
    viewport.style.width = viewport.style.height = 100 / next + '%';
    viewport.style.transform = 'scale(' + next + ')';
    scale.current = next;
    viewport.scrollLeft = left;
    viewport.scrollTop = top;
  };
  const tick = (now: number) => {
    const dt = last ? Math.min(60, now - last) : 16;
    last = now;
    const diff = target - scale.current;
    if (reduced.matches || Math.abs(diff) < 0.001) {
      apply(target);
      animation = last = 0;
      return;
    }
    apply(scale.current + diff * (1 - Math.exp(-dt / 42)));
    animation = requestAnimationFrame(tick);
  };
  const zoom = (value: number, clientX: number, clientY: number) => {
    const rect = frame.getBoundingClientRect();
    x = Number.isFinite(clientX) ? clientX - rect.left : rect.width / 2;
    y = Number.isFinite(clientY) ? clientY - rect.top : rect.height / 2;
    target = clamp(value);
    if (!animation) animation = requestAnimationFrame(tick);
  };
  const wheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      if (gestureStart) return;
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? frame.clientHeight : 1);
      zoom(target * Math.exp(-delta * 0.008), event.clientX, event.clientY);
    } else if (event.deltaX < 0 && Math.abs(event.deltaX) > Math.abs(event.deltaY) && viewport.scrollLeft <= 0) {
      event.preventDefault();
    }
  };
  const distance = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  const start = ({ touches }: TouchEvent) => {
    if (touches.length === 2) pinch = { distance: distance(touches[0], touches[1]), start: target };
  };
  const move = (event: TouchEvent) => {
    if (!pinch?.distance || event.touches.length !== 2) return;
    event.preventDefault();
    const [a,b] = [event.touches[0], event.touches[1]];
    zoom(pinch.start * distance(a,b) / pinch.distance, (a.clientX + b.clientX)/2, (a.clientY + b.clientY)/2);
  };
  const end = () => { pinch = undefined; };
  const gesture = (event: Event) => {
    event.preventDefault();
    if (event.type === 'gestureend') { gestureStart = 0; return; }
    if (pinch) return;
    if (event.type === 'gesturestart') gestureStart = target;
    const g = event as Gesture;
    if (gestureStart && g.scale > 0) zoom(gestureStart * g.scale, g.clientX, g.clientY);
  };

  apply(target);
  const controller = new AbortController();
  const options = { signal: controller.signal, passive: false };
  frame.addEventListener('wheel', wheel, options);
  frame.addEventListener('touchstart', start, { ...options, passive: true });
  frame.addEventListener('touchmove', move, options);
  frame.addEventListener('touchend', end, options);
  frame.addEventListener('touchcancel', end, options);
  for (const type of ['gesturestart','gesturechange','gestureend']) frame.addEventListener(type, gesture, options);
  return () => {
    controller.abort();
    cancelAnimationFrame(animation);
  };
}
