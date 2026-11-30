import { create } from 'zustand';
import { DEFAULTS, HISTORY_LIMIT } from '../config';
import type {
  AgentEvent,
  ClientMessage,
  ComponentPatch,
  ChannelPatch,
  ComponentType,
  DesignChannel,
  DesignComponent,
  DesignDocument,
  DesignOp,
  DrcSeverity,
  DrcViolation,
  GeometryPayload,
  Point,
  ServerMessage,
  TimelineEntry,
} from '../types/schema';
import {
  type Viewport,
  DEFAULT_VIEWPORT,
  chooseGridStep,
  contentBounds,
  fitViewport,
  snapPoint,
} from '../utils/coordinates';
import {
  type DesignData,
  type GeometryMap,
  affectedIds,
  applyOp,
  describeOp,
  dirtyGeometryIds,
  documentToData,
  geometryToMap,
  invertOp,
  pruneGeometry,
} from './designOps';

export type Transport = (msg: ClientMessage) => boolean;
let transport: Transport | null = null;
export function setTransport(next: Transport | null): void {
  transport = next;
}

export type ToolMode = 'select' | 'pan' | 'add-inlet' | 'add-outlet' | 'add-mixer' | 'draw-channel';
export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';
export interface Selection {
  type: 'component' | 'channel';
  id: string;
}
export interface ChannelDraft {
  sourceId: string;
  waypoints: Point[];
}
export interface HistoryEntry {
  opId: string;
  label: string;
  forward: DesignOp;
  inverse: DesignOp;
}
type HistoryKind = 'record' | 'undo' | 'redo' | 'none';
export interface PendingOp {
  opId: string;
  op: DesignOp;
  inverse: DesignOp;
  label: string;
  historyKind: HistoryKind;
  entry?: HistoryEntry;
  geometryBefore: GeometryMap;
}
export type AgentStep =
  | { kind: 'text'; text: string }
  | { kind: 'tool'; name: string; summary: string; result?: { ok: boolean; summary: string } };

export interface AgentRun {
  status: 'running' | 'done' | 'error';
  steps: AgentStep[];
  message?: string;
}

export interface PromptEntry {
  id: string;
  text: string;
  timestamp: number;
  status: 'sent' | 'failed';
  agent?: AgentRun;
}
export interface Rejection {
  message: string;
  label: string;
}
export interface DispatchOptions {
  label?: string;
  history?: HistoryKind;
  entry?: HistoryEntry;
}

export function reduceAgent(run: AgentRun | undefined, event: AgentEvent): AgentRun {
  const base: AgentRun = run ?? { status: 'running', steps: [] };
  switch (event.kind) {
    case 'started':
      return { ...base, status: 'running' };
    case 'text':
      return { ...base, steps: [...base.steps, { kind: 'text', text: event.text }] };
    case 'tool_call':
      return { ...base, steps: [...base.steps, { kind: 'tool', name: event.name, summary: event.summary }] };
    case 'tool_result': {
      const steps = [...base.steps];
      for (let i = 0; i < steps.length; i++) {
        const st = steps[i]!;
        if (st.kind === 'tool' && st.name === event.name && !st.result) {
          steps[i] = { ...st, result: { ok: event.ok, summary: event.summary } };
          break;
        }
      }
      return { ...base, steps };
    }
    case 'done':
      return { ...base, status: 'done', ...(event.reason === 'max_steps' ? { message: 'Schrittlimit erreicht – bitte ggf. „weiter“ schreiben.' } : {}) };
    case 'error':
      return { ...base, status: 'error', message: event.message };
  }
}

export interface DesignState {
  components: Record<string, DesignComponent>;
  channels: Record<string, DesignChannel>;
  geometry: GeometryMap;
  revision: number;
  hasSnapshot: boolean;

  selection: Selection | null;
  tool: ToolMode;
  channelDraft: ChannelDraft | null;
  snapEnabled: boolean;
  viewport: Viewport;
  canvasSize: { width: number; height: number };
  connection: ConnectionStatus;

  pending: Record<string, PendingOp>;
  past: HistoryEntry[];
  future: HistoryEntry[];
  timeline: TimelineEntry[];
  violations: DrcViolation[];
  violationSeverity: Record<string, DrcSeverity>;
  lastRejection: Rejection | null;
  prompts: PromptEntry[];

  dispatchOp: (op: DesignOp, options?: DispatchOptions) => string | null;
  updateComponent: (id: string, patch: ComponentPatch) => string | null;
  updateChannel: (id: string, patch: ChannelPatch) => string | null;
  deleteSelection: () => string | null;
  undo: () => boolean;
  redo: () => boolean;

  setTool: (tool: ToolMode) => void;
  select: (selection: Selection | null) => void;
  clickCanvas: (world: Point) => void;
  clickComponent: (id: string) => void;
  clickChannel: (id: string) => void;
  cancelInteraction: () => void;
  toggleSnap: () => void;
  snapStep: () => number;

  setViewport: (vp: Viewport) => void;
  setCanvasSize: (size: { width: number; height: number }) => void;
  resetViewport: () => void;
  fitToContent: () => void;

  sendPrompt: (text: string) => boolean;
  receiveAgentEvent: (promptId: string, event: AgentEvent) => void;

  setConnection: (status: ConnectionStatus) => void;
  receiveSnapshot: (msg: Extract<ServerMessage, { type: 'snapshot' }>) => void;
  receiveAck: (msg: Extract<ServerMessage, { type: 'op_applied' }>) => void;
  receiveRemoteOp: (msg: Extract<ServerMessage, { type: 'op_applied' }>) => void;
  receiveDrcFailure: (msg: { opId?: string; revision?: number; message?: string; violations: DrcViolation[] }) => void;
  receiveGeometry: (geometry: GeometryPayload) => void;
  setViolations: (violations: DrcViolation[]) => void;
  loadFixture: (doc: DesignDocument) => void;
}

let idCounter = 0;
export function newId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

function dataOf(s: Pick<DesignState, 'components' | 'channels'>): DesignData {
  return { components: s.components, channels: s.channels };
}

export function severityIndex(violations: DrcViolation[]): Record<string, DrcSeverity> {
  const index: Record<string, DrcSeverity> = {};
  for (const v of violations) {
    for (const id of v.elementIds) {
      if (index[id] !== 'error') index[id] = v.severity;
    }
  }
  return index;
}

function reconcile(
  s: Pick<DesignState, 'selection' | 'channelDraft'>,
  data: DesignData,
): Pick<DesignState, 'selection' | 'channelDraft'> {
  const sel = s.selection;
  const selectionOk = !sel || (sel.type === 'component' ? !!data.components[sel.id] : !!data.channels[sel.id]);
  const draftOk = !s.channelDraft || !!data.components[s.channelDraft.sourceId];
  return {
    selection: selectionOk ? sel : null,
    channelDraft: draftOk ? s.channelDraft : null,
  };
}

function pickGeometry(geometry: GeometryMap, ids: string[]): GeometryMap {
  const out: GeometryMap = {};
  for (const id of ids) if (geometry[id]) out[id] = geometry[id];
  return out;
}

function patchTimeline(tl: TimelineEntry[], opId: string, patch: Partial<TimelineEntry>): TimelineEntry[] {
  return tl.map((e) => (e.opId === opId ? { ...e, ...patch } : e));
}

const COMPONENT_PREFIX: Record<ComponentType, string> = { inlet: 'IN', outlet: 'OUT', mixer: 'MIX' };

export function createComponent(type: ComponentType, at: Point, existing: DesignComponent[]): DesignComponent {
  const n = existing.filter((c) => c.type === type).length + 1;
  const base = { id: newId('c'), x: at.x, y: at.y, label: `${COMPONENT_PREFIX[type]}${n}` };
  return type === 'mixer'
    ? { ...base, type, width: DEFAULTS.mixerWidthUm, height: DEFAULTS.mixerHeightUm }
    : { ...base, type, radius: DEFAULTS.portRadiusUm };
}

export const useDesignStore = create<DesignState>()((set, get) => ({
  components: {},
  channels: {},
  geometry: {},
  revision: -1,
  hasSnapshot: false,

  selection: null,
  tool: 'select',
  channelDraft: null,
  snapEnabled: true,
  viewport: DEFAULT_VIEWPORT,
  canvasSize: { width: 0, height: 0 },
  connection: 'connecting',

  pending: {},
  past: [],
  future: [],
  timeline: [],
  violations: [],
  violationSeverity: {},
  lastRejection: null,
  prompts: [],

  dispatchOp: (op, options = {}) => {
    const s = get();
    if (s.connection !== 'open') return null;
    const data = dataOf(s);
    const next = applyOp(data, op);
    if (next === data) return null;

    const historyKind = options.history ?? 'record';
    const opId = newId('op');
    const inverse = invertOp(data, op);
    const label = options.label ?? describeOp(op, data);
    const dirty = dirtyGeometryIds(data, op);

    let { past, future } = s;
    let entry = options.entry;
    if (historyKind === 'record') {
      entry = { opId, label, forward: op, inverse };
      past = [...past, entry].slice(-HISTORY_LIMIT);
      future = [];
    } else if (historyKind === 'undo' && entry) {
      past = past.filter((e) => e !== entry);
      future = [...future, entry];
    } else if (historyKind === 'redo' && entry) {
      future = future.filter((e) => e !== entry);
      past = [...past, entry];
    }

    set({
      components: next.components,
      channels: next.channels,
      geometry: pruneGeometry(s.geometry, dirty),
      pending: {
        ...s.pending,
        [opId]: { opId, op, inverse, label, historyKind, entry, geometryBefore: pickGeometry(s.geometry, dirty) },
      },
      past,
      future,
      timeline: [...s.timeline, { id: opId, opId, actor: 'human', label, timestamp: Date.now(), status: 'pending' }],
      ...reconcile(s, next),
    });
    transport?.({ type: 'op', opId, baseRevision: s.revision, op, label });
    return opId;
  },

  updateComponent: (id, patch) => get().dispatchOp({ kind: 'update_component', id, patch }),
  updateChannel: (id, patch) => get().dispatchOp({ kind: 'update_channel', id, patch }),

  deleteSelection: () => {
    const sel = get().selection;
    if (!sel) return null;
    return get().dispatchOp(sel.type === 'component' ? { kind: 'remove_component', id: sel.id } : { kind: 'remove_channel', id: sel.id });
  },

  undo: () => {
    const entry = get().past.at(-1);
    if (!entry) return false;
    return get().dispatchOp(entry.inverse, { history: 'undo', entry, label: `Rückgängig: ${entry.label}` }) !== null;
  },

  redo: () => {
    const entry = get().future.at(-1);
    if (!entry) return false;
    return get().dispatchOp(entry.forward, { history: 'redo', entry, label: `Wiederholt: ${entry.label}` }) !== null;
  },

  setTool: (tool) =>
    set((s) => ({
      tool,
      channelDraft: null,
      selection: tool === 'select' || tool === 'pan' ? s.selection : null,
    })),

  select: (selection) => set({ selection }),

  snapStep: () => chooseGridStep(get().viewport.scale).minor,

  clickCanvas: (world) => {
    const s = get();
    const p = s.snapEnabled ? snapPoint(world, s.snapStep()) : world;
    switch (s.tool) {
      case 'select':
        if (s.selection) set({ selection: null });
        break;
      case 'add-inlet':
      case 'add-outlet':
      case 'add-mixer': {
        const type: ComponentType = s.tool === 'add-inlet' ? 'inlet' : s.tool === 'add-outlet' ? 'outlet' : 'mixer';
        const component = createComponent(type, p, Object.values(s.components));
        if (get().dispatchOp({ kind: 'add_component', component })) set({ selection: { type: 'component', id: component.id } });
        break;
      }
      case 'draw-channel':
        if (s.channelDraft) set({ channelDraft: { ...s.channelDraft, waypoints: [...s.channelDraft.waypoints, p] } });
        break;
      case 'pan':
        break;
    }
  },

  clickComponent: (id) => {
    const s = get();
    if (s.tool === 'select') {
      set({ selection: { type: 'component', id } });
    } else if (s.tool === 'draw-channel') {
      if (!s.channelDraft) {
        set({ channelDraft: { sourceId: id, waypoints: [] } });
      } else if (s.channelDraft.sourceId !== id) {
        const channel: DesignChannel = {
          id: newId('ch'),
          sourceId: s.channelDraft.sourceId,
          targetId: id,
          width: DEFAULTS.channelWidthUm,
          waypoints: s.channelDraft.waypoints,
        };
        set({ channelDraft: null });
        if (get().dispatchOp({ kind: 'add_channel', channel })) set({ selection: { type: 'channel', id: channel.id } });
      }
    }
  },

  clickChannel: (id) => {
    if (get().tool === 'select') set({ selection: { type: 'channel', id } });
  },

  cancelInteraction: () => {
    const s = get();
    if (s.channelDraft) set({ channelDraft: null });
    else set({ tool: 'select', selection: null });
  },

  toggleSnap: () => set((s) => ({ snapEnabled: !s.snapEnabled })),

  setViewport: (viewport) => set({ viewport }),
  setCanvasSize: (canvasSize) => set({ canvasSize }),
  resetViewport: () => set({ viewport: DEFAULT_VIEWPORT }),
  fitToContent: () => {
    const s = get();
    const bounds = contentBounds(Object.values(s.components), Object.values(s.channels));
    set({ viewport: fitViewport(bounds, s.canvasSize) });
  },

  sendPrompt: (text) => {
    const trimmed = text.trim();
    if (!trimmed) return false;
    const id = newId('p');
    const ok = transport?.({ type: 'prompt', promptId: id, text: trimmed }) ?? false;
    const entry: PromptEntry = { id, text: trimmed, timestamp: Date.now(), status: ok ? 'sent' : 'failed', ...(ok ? { agent: { status: 'running', steps: [] } } : {}) };
    set((s) => ({ prompts: [...s.prompts, entry] }));
    return ok;
  },

  receiveAgentEvent: (promptId, event) =>
    set((s) => ({ prompts: s.prompts.map((p) => (p.id === promptId ? { ...p, agent: reduceAgent(p.agent, event) } : p)) })),

  setConnection: (connection) =>
    set((s) => ({
      connection,
      prompts:
        connection === 'open' || !s.prompts.some((p) => p.agent?.status === 'running')
          ? s.prompts
          : s.prompts.map((p) => (p.agent?.status === 'running' ? { ...p, agent: { ...p.agent, status: 'error' as const, message: 'Verbindung unterbrochen.' } } : p)),
    })),

  receiveSnapshot: (msg) => {
    const s = get();
    const data = documentToData(msg.document);
    const violations = msg.violations ?? [];
    set({
      ...data,
      geometry: geometryToMap(msg.document.geometry),
      revision: msg.document.revision,
      hasSnapshot: true,
      pending: {},
      timeline: msg.timeline ?? s.timeline.map((e) => (e.status === 'pending' ? { ...e, status: 'rejected' as const } : e)),
      violations,
      violationSeverity: severityIndex(violations),
      lastRejection: null,
      ...reconcile(s, data),
    });
  },

  receiveAck: (msg) => {
    const s = get();
    if (!msg.opId || !s.pending[msg.opId]) return;
    const { [msg.opId]: _acked, ...pending } = s.pending;
    const violations = msg.violations ?? [];
    set({
      pending,
      revision: msg.revision,
      geometry: geometryToMap(msg.geometry, s.geometry),
      timeline: patchTimeline(s.timeline, msg.opId, { status: 'applied', revision: msg.revision }),
      violations,
      violationSeverity: severityIndex(violations),
      lastRejection: null,
    });
  },

  receiveRemoteOp: (msg) => {
    const s = get();
    const data = dataOf(s);
    const next = applyOp(data, msg.op);
    const violations = msg.violations ?? s.violations;
    set({
      components: next.components,
      channels: next.channels,
      revision: msg.revision,
      geometry: geometryToMap(msg.geometry, pruneGeometry(s.geometry, dirtyGeometryIds(data, msg.op))),
      timeline: [
        ...s.timeline,
        {
          id: `r${msg.revision}_${newId('t')}`,
          actor: msg.actor,
          label: msg.label ?? describeOp(msg.op, data),
          revision: msg.revision,
          timestamp: msg.timestamp ?? Date.now(),
          status: 'applied',
        },
      ],
      violations,
      violationSeverity: severityIndex(violations),
      ...reconcile(s, next),
    });
  },

  receiveDrcFailure: (msg) => {
    const s = get();
    const pend = msg.opId ? s.pending[msg.opId] : undefined;
    const violations = msg.violations ?? [];
    const severity = severityIndex(violations);
    const message = msg.message ?? violations[0]?.message ?? 'Entwurfsregel verletzt';

    if (!pend) {
      set({ violations, violationSeverity: severity, lastRejection: { message, label: 'Unbekannte Änderung' } });
      return;
    }

    for (const id of affectedIds(pend.op)) if (!severity[id]) severity[id] = 'error';

    const data = dataOf(s);
    const rolledBack = applyOp(data, pend.inverse);
    const { [pend.opId]: _dropped, ...pending } = s.pending;

    let { past, future } = s;
    if (pend.historyKind === 'record') past = past.filter((e) => e.opId !== pend.opId);
    else if (pend.historyKind === 'undo' && pend.entry) {
      future = future.filter((e) => e !== pend.entry);
      past = [...past, pend.entry];
    } else if (pend.historyKind === 'redo' && pend.entry) {
      past = past.filter((e) => e !== pend.entry);
      future = [...future, pend.entry];
    }

    set({
      components: rolledBack.components,
      channels: rolledBack.channels,
      geometry: { ...s.geometry, ...pend.geometryBefore },
      pending,
      past,
      future,
      revision: msg.revision ?? s.revision,
      timeline: patchTimeline(s.timeline, pend.opId, { status: 'rejected' }),
      violations,
      violationSeverity: severity,
      lastRejection: { message, label: pend.label },
      ...reconcile(s, rolledBack),
    });
  },

  receiveGeometry: (geometry) => set((s) => ({ geometry: geometryToMap(geometry, s.geometry) })),

  setViolations: (violations) => set({ violations, violationSeverity: severityIndex(violations) }),

  loadFixture: (doc) => {
    const s = get();
    if (s.hasSnapshot) return;
    const data = documentToData(doc);
    set({ ...data, geometry: geometryToMap(doc.geometry), revision: doc.revision, ...reconcile(s, data) });
  },
}));
