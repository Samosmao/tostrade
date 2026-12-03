export interface Viewport { start: number; span: number }

export function fitViewport(count: number, visible = 110): Viewport {
  const span = Math.max(12, Math.min(count + 8, visible));
  return { start: count + 4 - span, span };
}

export function clampViewport(view: Viewport, count: number): Viewport {
  return { span: view.span, start: Math.max(-view.span * 0.8, Math.min(count - view.span * 0.2, view.start)) };
}

export function zoomViewport(view: Viewport, factor: number, anchor: number, count: number): Viewport {
  const span = Math.max(8, Math.min(Math.max(18, count * 1.2), view.span * factor));
  return clampViewport({ span, start: view.start + anchor * (view.span - span) }, count);
}

export function panViewport(view: Viewport, fraction: number, count: number): Viewport {
  return clampViewport({ ...view, start: view.start - fraction * view.span }, count);
}
