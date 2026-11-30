import type {
  DesignChannel,
  DesignComponent,
  DesignDocument,
  DesignOp,
  GeometryPayload,
  Ring,
} from '../types/schema';
import { CONTRACT_VERSION } from '../types/schema';

export interface DesignData {
  components: Record<string, DesignComponent>;
  channels: Record<string, DesignChannel>;
}

export type GeometryMap = Record<string, Ring[]>;

export function documentToData(doc: Pick<DesignDocument, 'components' | 'channels'>): DesignData {
  const components: Record<string, DesignComponent> = {};
  const channels: Record<string, DesignChannel> = {};
  for (const c of doc.components) components[c.id] = c;
  for (const ch of doc.channels) channels[ch.id] = ch;
  return { components, channels };
}

export function dataToDocument(data: DesignData, revision: number): DesignDocument {
  return {
    version: CONTRACT_VERSION,
    revision,
    components: Object.values(data.components),
    channels: Object.values(data.channels),
  };
}

export function geometryToMap(geometry: GeometryPayload | undefined, base: GeometryMap = {}): GeometryMap {
  if (!geometry) return base;
  const next = { ...base };
  for (const p of geometry.polygons) next[p.ownerId] = p.rings;
  return next;
}

function isNoop(current: object, patch: object): boolean {
  const cur = current as Record<string, unknown>;
  return Object.entries(patch).every(([k, v]) => cur[k] === v || JSON.stringify(cur[k]) === JSON.stringify(v));
}

export function applyOp(data: DesignData, op: DesignOp): DesignData {
  switch (op.kind) {
    case 'add_component': {
      return { ...data, components: { ...data.components, [op.component.id]: op.component } };
    }
    case 'update_component': {
      const current = data.components[op.id];
      if (!current || isNoop(current, op.patch)) return data;
      const next = { ...current, ...op.patch } as DesignComponent;
      return { ...data, components: { ...data.components, [op.id]: next } };
    }
    case 'remove_component': {
      if (!data.components[op.id]) return data;
      const { [op.id]: _removed, ...components } = data.components;
      const channels: Record<string, DesignChannel> = {};
      for (const ch of Object.values(data.channels)) {
        if (ch.sourceId !== op.id && ch.targetId !== op.id) channels[ch.id] = ch;
      }
      return { components, channels };
    }
    case 'add_channel': {
      const { sourceId, targetId } = op.channel;
      if (!data.components[sourceId] || !data.components[targetId]) return data;
      return { ...data, channels: { ...data.channels, [op.channel.id]: op.channel } };
    }
    case 'update_channel': {
      const current = data.channels[op.id];
      if (!current || isNoop(current, op.patch)) return data;
      return { ...data, channels: { ...data.channels, [op.id]: { ...current, ...op.patch } } };
    }
    case 'remove_channel': {
      if (!data.channels[op.id]) return data;
      const { [op.id]: _removed, ...channels } = data.channels;
      return { ...data, channels };
    }
    case 'batch': {
      let next = data;
      for (const inner of op.ops) next = applyOp(next, inner);
      return next;
    }
  }
}

function pick<T extends object>(source: T, keys: string[]): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = (source as Record<string, unknown>)[k];
  return out as Partial<T>;
}

export function invertOp(data: DesignData, op: DesignOp): DesignOp {
  switch (op.kind) {
    case 'add_component': {
      const existing = data.components[op.component.id];
      return existing ? { kind: 'add_component', component: existing } : { kind: 'remove_component', id: op.component.id };
    }
    case 'update_component': {
      const current = data.components[op.id];
      return { kind: 'update_component', id: op.id, patch: current ? pick(current, Object.keys(op.patch)) : {} };
    }
    case 'remove_component': {
      const current = data.components[op.id];
      if (!current) return { kind: 'batch', ops: [] };
      const attached = Object.values(data.channels).filter((ch) => ch.sourceId === op.id || ch.targetId === op.id);
      return {
        kind: 'batch',
        ops: [{ kind: 'add_component', component: current }, ...attached.map((channel) => ({ kind: 'add_channel', channel }) as DesignOp)],
      };
    }
    case 'add_channel': {
      const existing = data.channels[op.channel.id];
      return existing ? { kind: 'add_channel', channel: existing } : { kind: 'remove_channel', id: op.channel.id };
    }
    case 'update_channel': {
      const current = data.channels[op.id];
      return { kind: 'update_channel', id: op.id, patch: current ? pick(current, Object.keys(op.patch)) : {} };
    }
    case 'remove_channel': {
      const current = data.channels[op.id];
      return current ? { kind: 'add_channel', channel: current } : { kind: 'batch', ops: [] };
    }
    case 'batch': {
      const inverses: DesignOp[] = [];
      let state = data;
      for (const inner of op.ops) {
        inverses.push(invertOp(state, inner));
        state = applyOp(state, inner);
      }
      return { kind: 'batch', ops: inverses.reverse() };
    }
  }
}

export function affectedIds(op: DesignOp): string[] {
  switch (op.kind) {
    case 'add_component':
      return [op.component.id];
    case 'add_channel':
      return [op.channel.id];
    case 'update_component':
    case 'remove_component':
    case 'update_channel':
    case 'remove_channel':
      return [op.id];
    case 'batch':
      return op.ops.flatMap(affectedIds);
  }
}

export function dirtyGeometryIds(data: DesignData, op: DesignOp): string[] {
  const ids = new Set(affectedIds(op));
  for (const ch of Object.values(data.channels)) {
    if (ids.has(ch.sourceId) || ids.has(ch.targetId)) ids.add(ch.id);
  }
  return [...ids];
}

export function pruneGeometry(geometry: GeometryMap, ids: string[]): GeometryMap {
  if (!ids.some((id) => id in geometry)) return geometry;
  const next = { ...geometry };
  for (const id of ids) delete next[id];
  return next;
}

const TYPE_LABEL: Record<string, string> = { inlet: 'Einlass', outlet: 'Auslass', mixer: 'Mischer' };

export function describeOp(op: DesignOp, data: DesignData): string {
  const name = (id: string) => {
    const c = data.components[id];
    return c ? `${TYPE_LABEL[c.type]} ${c.label ?? id}` : `Kanal ${id}`;
  };
  switch (op.kind) {
    case 'add_component':
      return `${TYPE_LABEL[op.component.type]} hinzugefügt`;
    case 'update_component': {
      const keys = Object.keys(op.patch);
      const moved = keys.length > 0 && keys.every((k) => k === 'x' || k === 'y');
      return `${name(op.id)} ${moved ? 'verschoben' : 'geändert'}`;
    }
    case 'remove_component':
      return `${name(op.id)} gelöscht`;
    case 'add_channel':
      return 'Kanal hinzugefügt';
    case 'update_channel': {
      const keys = Object.keys(op.patch);
      return keys.length === 1 && keys[0] === 'waypoints' ? 'Kanalverlauf geändert' : 'Kanal geändert';
    }
    case 'remove_channel':
      return 'Kanal gelöscht';
    case 'batch':
      return op.ops.length === 1 ? describeOp(op.ops[0], data) : `${op.ops.length} Änderungen`;
  }
}
