import type { DesignChannel, DesignComponent, Point } from '../types/schema';

export const UM_PER_MM = 1000;
export const umToMm = (um: number): number => um / UM_PER_MM;
export const mmToUm = (mm: number): number => mm * UM_PER_MM;

export interface Viewport {
  x: number;
  y: number;
  scale: number;
}

export const MIN_SCALE = 0.002;
export const MAX_SCALE = 5;
export const DEFAULT_VIEWPORT: Viewport = { x: 120, y: 120, scale: 0.05 };

export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

export function worldToScreen(p: Point, vp: Viewport): Point {
  return { x: p.x * vp.scale + vp.x, y: p.y * vp.scale + vp.y };
}

export function screenToWorld(p: Point, vp: Viewport): Point {
  return { x: (p.x - vp.x) / vp.scale, y: (p.y - vp.y) / vp.scale };
}

export function zoomAtPoint(vp: Viewport, pointer: Point, factor: number): Viewport {
  const scale = clamp(vp.scale * factor, MIN_SCALE, MAX_SCALE);
  const k = scale / vp.scale;
  return {
    scale,
    x: pointer.x - (pointer.x - vp.x) * k,
    y: pointer.y - (pointer.y - vp.y) * k,
  };
}

export function snapValue(value: number, step: number): number {
  if (!(step > 0)) return value;
  const snapped = Math.round(value / step) * step;
  return snapped === 0 ? 0 : snapped;
}

export function snapPoint(p: Point, step: number): Point {
  return { x: snapValue(p.x, step), y: snapValue(p.y, step) };
}

export interface GridStep {
  minor: number;
  major: number;
}

export function chooseGridStep(scale: number, minPx = 10): GridStep {
  let minor = 1;
  while (minor * scale < minPx && minor < 1e8) minor *= 10;
  return { minor, major: minor * 10 };
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function componentExtent(c: DesignComponent): { hw: number; hh: number } {
  return c.type === 'mixer' ? { hw: c.width / 2, hh: c.height / 2 } : { hw: c.radius, hh: c.radius };
}

export function contentBounds(components: DesignComponent[], channels: DesignChannel[]): Bounds | null {
  let b: Bounds | null = null;
  const grow = (x0: number, y0: number, x1: number, y1: number) => {
    b = b
      ? { minX: Math.min(b.minX, x0), minY: Math.min(b.minY, y0), maxX: Math.max(b.maxX, x1), maxY: Math.max(b.maxY, y1) }
      : { minX: x0, minY: y0, maxX: x1, maxY: y1 };
  };
  for (const c of components) {
    const { hw, hh } = componentExtent(c);
    grow(c.x - hw, c.y - hh, c.x + hw, c.y + hh);
  }
  for (const ch of channels) {
    for (const p of ch.waypoints) grow(p.x - ch.width / 2, p.y - ch.width / 2, p.x + ch.width / 2, p.y + ch.width / 2);
  }
  return b;
}

export function fitViewport(
  bounds: Bounds | null,
  size: { width: number; height: number },
  paddingPx = 64,
): Viewport {
  if (!bounds || size.width <= 0 || size.height <= 0) return DEFAULT_VIEWPORT;
  const bw = Math.max(bounds.maxX - bounds.minX, 1);
  const bh = Math.max(bounds.maxY - bounds.minY, 1);
  const scale = clamp(
    Math.min((size.width - 2 * paddingPx) / bw, (size.height - 2 * paddingPx) / bh),
    MIN_SCALE,
    MAX_SCALE,
  );
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  return { scale, x: size.width / 2 - cx * scale, y: size.height / 2 - cy * scale };
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1);
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function insertionIndexForWaypoint(polyline: Point[], p: Point): number {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < polyline.length - 1; i++) {
    const d = distanceToSegment(p, polyline[i], polyline[i + 1]);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

export function formatLength(um: number): string {
  if (Math.abs(um) < UM_PER_MM) return `${Math.round(um * 10) / 10} µm`;
  return `${Math.round(umToMm(um) * 1000) / 1000} mm`;
}

export function formatPoint(p: Point): string {
  return `${Math.round(p.x)}, ${Math.round(p.y)} µm`;
}
