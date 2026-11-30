
export const CONTRACT_VERSION = 0 as const;

export interface Point {
  x: number;
  y: number;
}

export type Ring = Array<[number, number]>;

export type ComponentType = 'inlet' | 'outlet' | 'mixer';

interface ComponentBase {
  id: string;
  x: number;
  y: number;
  label?: string;
}

export interface PortComponent extends ComponentBase {
  type: 'inlet' | 'outlet';
  radius: number;
}

export interface MixerComponent extends ComponentBase {
  type: 'mixer';
  width: number;
  height: number;
}

export type DesignComponent = PortComponent | MixerComponent;

export interface DesignChannel {
  id: string;
  sourceId: string;
  targetId: string;
  width: number;
  waypoints: Point[];
}

export interface PolygonEntry {
  ownerId: string;
  kind: 'channel' | 'component' | 'union';
  rings: Ring[];
}

export interface GeometryPayload {
  polygons: PolygonEntry[];
}

export interface DesignDocument {
  version: typeof CONTRACT_VERSION;
  revision: number;
  components: DesignComponent[];
  channels: DesignChannel[];
  geometry?: GeometryPayload;
}

export type ComponentPatch = Partial<{
  x: number;
  y: number;
  label: string;
  radius: number;
  width: number;
  height: number;
}>;

export type ChannelPatch = Partial<{
  sourceId: string;
  targetId: string;
  width: number;
  waypoints: Point[];
}>;

export type DesignOp =
  | { kind: 'add_component'; component: DesignComponent }
  | { kind: 'update_component'; id: string; patch: ComponentPatch }
  | { kind: 'remove_component'; id: string }
  | { kind: 'add_channel'; channel: DesignChannel }
  | { kind: 'update_channel'; id: string; patch: ChannelPatch }
  | { kind: 'remove_channel'; id: string }
  | { kind: 'batch'; ops: DesignOp[] };

export type DrcSeverity = 'error' | 'warning';

export interface DrcViolation {
  code: string;
  severity: DrcSeverity;
  message: string;
  elementIds: string[];
  location?: Point;
  value?: number;
  limit?: number;
}

export type ActorKind = 'human' | 'ai' | 'system';

export interface TimelineEntry {
  id: string;
  actor: ActorKind;
  label: string;
  revision?: number;
  timestamp: number;
  status: 'pending' | 'applied' | 'rejected';
  opId?: string;
}

export type ClientMessage =
  | { type: 'op'; opId: string; baseRevision: number; op: DesignOp; label?: string }
  | { type: 'prompt'; promptId: string; text: string };

export type AgentEvent =
  | { kind: 'started'; provider: string; model: string }
  | { kind: 'text'; text: string }
  | { kind: 'tool_call'; name: string; summary: string }
  | { kind: 'tool_result'; name: string; ok: boolean; summary: string }
  | { kind: 'done'; steps: number; reason: 'end' | 'max_steps' }
  | { kind: 'error'; message: string };

export type ServerMessage =
  | { type: 'agent_event'; promptId: string; event: AgentEvent }
  | { type: 'snapshot'; document: DesignDocument; timeline?: TimelineEntry[]; violations?: DrcViolation[] }
  | {
      type: 'op_applied';
      opId?: string;
      actor: ActorKind;
      op: DesignOp;
      revision: number;
      label?: string;
      timestamp?: number;
      geometry?: GeometryPayload;
      violations?: DrcViolation[];
    }
  | { type: 'DRC_FAILED'; opId?: string; revision?: number; message?: string; violations: DrcViolation[] }
  | { type: 'geometry'; revision?: number; geometry: GeometryPayload }
  | { type: 'drc_report'; violations: DrcViolation[] }
  | { type: 'error'; message: string; opId?: string };

const SERVER_TYPES = new Set(['snapshot', 'op_applied', 'DRC_FAILED', 'geometry', 'drc_report', 'error', 'agent_event']);

export function isServerMessage(value: unknown): value is ServerMessage {
  if (typeof value !== 'object' || value === null) return false;
  const type = (value as { type?: unknown }).type;
  return typeof type === 'string' && SERVER_TYPES.has(type);
}
