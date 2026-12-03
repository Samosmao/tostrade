import { panViewport, zoomViewport, type Viewport } from './ViewportController';

export type PointerPoint = { x: number; y: number };
const separation = (a: PointerPoint, b: PointerPoint) => Math.hypot(a.x - b.x, a.y - b.y);

export class ChartInteractionController {
  private points = new Map<number, PointerPoint>();

  begin(id: number, point: PointerPoint) { this.points.set(id, point); }
  end(id: number) { this.points.delete(id); }

  move(id: number, point: PointerPoint, view: Viewport, width: number, count: number): Viewport | null {
    const previous = this.points.get(id);
    if (!previous) return null;
    const peer = [...this.points].find(([key]) => key !== id)?.[1];
    this.points.set(id, point);
    if (!peer) return panViewport(view, (point.x - previous.x) / width, count);
    const before = separation(previous, peer);
    const after = separation(point, peer);
    const center = (previous.x + peer.x) / (2 * width);
    const zoom = zoomViewport(view, Math.max(4, before) / Math.max(4, after), center, count);
    return panViewport(zoom, (point.x - previous.x) / (2 * width), count);
  }
}
