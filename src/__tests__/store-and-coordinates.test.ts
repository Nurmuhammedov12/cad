import { beforeEach, describe, expect, it, vi } from 'vitest';
import { routeServerMessage } from '../services/wsClient';
import { setTransport, useDesignStore } from '../store/useDesignStore';
import { CONTRACT_VERSION, type ClientMessage, type DesignDocument } from '../types/schema';
import {
  chooseGridStep,
  fitViewport,
  formatLength,
  insertionIndexForWaypoint,
  screenToWorld,
  snapValue,
  worldToScreen,
  zoomAtPoint,
  contentBounds,
} from '../utils/coordinates';

const FIXTURE: DesignDocument = {
  version: CONTRACT_VERSION,
  revision: 1,
  components: [
    { id: 'in1', type: 'inlet', x: 0, y: 0, radius: 1000, label: 'IN1' },
    { id: 'mix1', type: 'mixer', x: 10_000, y: 0, width: 4000, height: 2000, label: 'MIX1' },
    { id: 'out1', type: 'outlet', x: 20_000, y: 0, radius: 1000, label: 'OUT1' },
  ],
  channels: [
    { id: 'ch1', sourceId: 'in1', targetId: 'mix1', width: 100, waypoints: [] },
    { id: 'ch2', sourceId: 'mix1', targetId: 'out1', width: 100, waypoints: [{ x: 15_000, y: 3000 }] },
  ],
  geometry: { polygons: [{ ownerId: 'ch1', kind: 'channel', rings: [[[0, -50], [8000, -50], [8000, 50], [0, 50]]] }] },
};

const store = () => useDesignStore.getState();
const sent: ClientMessage[] = [];

beforeEach(() => {
  sent.length = 0;
  useDesignStore.setState(useDesignStore.getInitialState(), true);
  setTransport(vi.fn((m: ClientMessage) => (sent.push(m), true)));
  store().setConnection('open');
  store().receiveSnapshot({ type: 'snapshot', document: FIXTURE });
});

describe('coordinates (µm <-> px)', () => {
  const vp = { x: 120, y: 80, scale: 0.05 };

  it('converts world <-> screen and round-trips', () => {
    expect(worldToScreen({ x: 1000, y: 2000 }, vp)).toEqual({ x: 170, y: 180 });
    const p = { x: 12_345, y: -6789 };
    const back = screenToWorld(worldToScreen(p, vp), vp);
    expect(back.x).toBeCloseTo(p.x, 6);
    expect(back.y).toBeCloseTo(p.y, 6);
  });

  it('zooms to the pointer: the world point under the cursor stays put', () => {
    const pointer = { x: 400, y: 300 };
    const before = screenToWorld(pointer, vp);
    const zoomed = zoomAtPoint(vp, pointer, 2);
    expect(zoomed.scale).toBeCloseTo(0.1);
    const after = screenToWorld(pointer, zoomed);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    expect(zoomAtPoint(vp, pointer, 1e9).scale).toBe(5);
  });

  it('snaps values, picks a grid step by zoom and formats lengths', () => {
    expect(snapValue(1049, 100)).toBe(1000);
    expect(snapValue(1051, 100)).toBe(1100);
    expect(Object.is(snapValue(-0.2, 1), 0)).toBe(true);
    expect(chooseGridStep(0.05)).toEqual({ minor: 1000, major: 10_000 });
    expect(chooseGridStep(1)).toEqual({ minor: 10, major: 100 });
    expect(formatLength(250)).toBe('250 µm');
    expect(formatLength(1500)).toBe('1.5 mm');
  });

  it('fits content into the canvas and inserts waypoints on the nearest segment', () => {
    const bounds = contentBounds(FIXTURE.components, FIXTURE.channels)!;
    const fit = fitViewport(bounds, { width: 1000, height: 600 }, 50);
    const tl = worldToScreen({ x: bounds.minX, y: bounds.minY }, fit);
    const br = worldToScreen({ x: bounds.maxX, y: bounds.maxY }, fit);
    expect(tl.x).toBeGreaterThanOrEqual(49);
    expect(br.x).toBeLessThanOrEqual(951);
    expect(br.y).toBeLessThanOrEqual(551);

    const poly = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
    expect(insertionIndexForWaypoint(poly, { x: 50, y: 2 })).toBe(0);
    expect(insertionIndexForWaypoint(poly, { x: 98, y: 60 })).toBe(1);
  });
});

describe('design store', () => {
  it('applies edits optimistically and sends the op to the backend', () => {
    const opId = store().updateComponent('in1', { x: 500, y: 250 })!;
    expect(opId).toBeTruthy();
    expect(store().components.in1).toMatchObject({ x: 500, y: 250 });
    expect(store().pending[opId]).toBeDefined();
    expect(store().timeline.at(-1)).toMatchObject({ actor: 'human', status: 'pending' });
    expect(sent).toEqual([expect.objectContaining({ type: 'op', opId, baseRevision: 1, op: { kind: 'update_component', id: 'in1', patch: { x: 500, y: 250 } } })]);
  });

  it('acknowledges own ops without re-applying them, and drops stale polygons', () => {
    const opId = store().updateChannel('ch1', { width: 200 })!;
    expect(store().geometry.ch1).toBeUndefined();
    routeServerMessage({ type: 'op_applied', opId, actor: 'human', revision: 2, op: { kind: 'update_channel', id: 'ch1', patch: { width: 200 } } });
    expect(store().pending[opId]).toBeUndefined();
    expect(store().revision).toBe(2);
    expect(store().channels.ch1.width).toBe(200);
    expect(store().timeline.at(-1)).toMatchObject({ status: 'applied', revision: 2 });
  });

  it('supports undo/redo through inverse operations', () => {
    store().updateComponent('in1', { x: 500 });
    expect(store().past).toHaveLength(1);

    expect(store().undo()).toBe(true);
    expect(store().components.in1.x).toBe(0);
    expect(store().future).toHaveLength(1);
    expect(sent.at(-1)).toMatchObject({ op: { kind: 'update_component', id: 'in1', patch: { x: 0 } } });

    expect(store().redo()).toBe(true);
    expect(store().components.in1.x).toBe(500);
    expect(store().past).toHaveLength(1);
    expect(store().future).toHaveLength(0);
    expect(store().undo() && store().undo()).toBe(false);
  });

  it('removing a component cascades to its channels and undo restores both', () => {
    store().select({ type: 'component', id: 'mix1' });
    store().deleteSelection();
    expect(store().components.mix1).toBeUndefined();
    expect(Object.keys(store().channels)).toEqual([]);
    expect(store().selection).toBeNull();

    store().undo();
    expect(store().components.mix1).toBeDefined();
    expect(Object.keys(store().channels).sort()).toEqual(['ch1', 'ch2']);
    expect(store().channels.ch2.waypoints).toEqual([{ x: 15_000, y: 3000 }]);
  });

  it('rolls back an optimistic edit when the backend answers DRC_FAILED', () => {
    const opId = store().updateChannel('ch1', { width: 5 })!;
    expect(store().channels.ch1.width).toBe(5);

    routeServerMessage({
      type: 'DRC_FAILED',
      opId,
      violations: [{ code: 'MIN_CHANNEL_WIDTH', severity: 'error', message: 'Kanal zu schmal', elementIds: ['ch1'], value: 5, limit: 10 }],
    });

    expect(store().channels.ch1.width).toBe(100);
    expect(store().geometry.ch1).toBeDefined();
    expect(store().pending[opId]).toBeUndefined();
    expect(store().past).toHaveLength(0);
    expect(store().violationSeverity.ch1).toBe('error');
    expect(store().lastRejection?.message).toBe('Kanal zu schmal');
    expect(store().timeline.at(-1)?.status).toBe('rejected');
  });

  it('applies remote (AI) edits live and attributes them in the timeline', () => {
    routeServerMessage({
      type: 'op_applied',
      actor: 'ai',
      revision: 2,
      label: 'KI: Kanäle schmaler',
      op: { kind: 'batch', ops: [{ kind: 'update_channel', id: 'ch1', patch: { width: 80 } }, { kind: 'update_channel', id: 'ch2', patch: { width: 80 } }] },
    });
    expect(store().channels.ch1.width).toBe(80);
    expect(store().channels.ch2.width).toBe(80);
    expect(store().revision).toBe(2);
    expect(store().timeline.at(-1)).toMatchObject({ actor: 'ai', label: 'KI: Kanäle schmaler', status: 'applied' });
    expect(sent).toHaveLength(0);
  });

  it('locks editing while the socket is not open', () => {
    store().setConnection('reconnecting');
    expect(store().updateComponent('in1', { x: 1 })).toBeNull();
    expect(store().components.in1.x).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('places components with the add tool at the snapped click position', () => {
    store().setTool('add-mixer');
    store().clickCanvas({ x: 3141, y: 2718 });
    const placed = Object.values(store().components).find((c) => c.id !== 'in1' && c.type === 'mixer' && c.x === 3000);
    expect(placed).toMatchObject({ x: 3000, y: 3000, label: 'MIX2' });
    expect(store().selection).toEqual({ type: 'component', id: placed!.id });
  });
});
