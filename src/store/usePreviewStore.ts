import { create } from 'zustand';
import type { Point } from '../types/schema';

export interface SizePreview {
  radius?: number;
  width?: number;
  height?: number;
}

interface PreviewState {
  anchors: Record<string, Point>;
  sizes: Record<string, SizePreview>;
  waypoints: Record<string, Point[]>;
  cursor: Point | null;

  setAnchor: (id: string, p: Point) => void;
  clearAnchor: (id: string) => void;
  setSize: (id: string, s: SizePreview) => void;
  clearSize: (id: string) => void;
  setWaypoints: (channelId: string, pts: Point[]) => void;
  clearWaypoints: (channelId: string) => void;
  setCursor: (p: Point | null) => void;
}

function without<T>(rec: Record<string, T>, id: string): Record<string, T> {
  if (!(id in rec)) return rec;
  const { [id]: _drop, ...rest } = rec;
  return rest;
}

export const usePreviewStore = create<PreviewState>()((set) => ({
  anchors: {},
  sizes: {},
  waypoints: {},
  cursor: null,
  setAnchor: (id, p) => set((s) => ({ anchors: { ...s.anchors, [id]: p } })),
  clearAnchor: (id) => set((s) => ({ anchors: without(s.anchors, id) })),
  setSize: (id, size) => set((s) => ({ sizes: { ...s.sizes, [id]: size } })),
  clearSize: (id) => set((s) => ({ sizes: without(s.sizes, id) })),
  setWaypoints: (id, pts) => set((s) => ({ waypoints: { ...s.waypoints, [id]: pts } })),
  clearWaypoints: (id) => set((s) => ({ waypoints: without(s.waypoints, id) })),
  setCursor: (p) => set({ cursor: p }),
}));
