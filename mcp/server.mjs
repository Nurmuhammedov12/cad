#!/usr/bin/env node
// MCP server (stdio) for the microfluidics CAD.
// Connects to the design backend over the same WebSocket the browser uses, so every
// change made through a tool shows up live in the open CAD (timeline actor = "KI").
// stdout is the MCP protocol channel: log only to stderr.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import WebSocket from 'ws';
import { z } from 'zod';

const WS_URL = process.env.CAD_WS_URL ?? 'ws://localhost:8080/ws/design';
const API_BASE = process.env.CAD_API_BASE ?? 'http://localhost:8080';
const ACK_TIMEOUT_MS = 8000;
const DEFAULTS = { portRadius: 1000, mixerWidth: 5000, mixerHeight: 2000, channelWidth: 100 };
const PREFIX = { inlet: 'IN', outlet: 'OUT', mixer: 'MIX' };

const log = (...args) => console.error('[cad-mcp]', ...args);

// ---------------------------------------------------------------- document mirror

const doc = { revision: 0, components: new Map(), channels: new Map(), violations: [] };

function applyOp(op) {
  switch (op.kind) {
    case 'add_component': doc.components.set(op.component.id, op.component); break;
    case 'update_component': {
      const c = doc.components.get(op.id);
      if (c) doc.components.set(op.id, { ...c, ...op.patch });
      break;
    }
    case 'remove_component':
      doc.components.delete(op.id);
      for (const ch of [...doc.channels.values()]) {
        if (ch.sourceId === op.id || ch.targetId === op.id) doc.channels.delete(ch.id);
      }
      break;
    case 'add_channel': doc.channels.set(op.channel.id, op.channel); break;
    case 'update_channel': {
      const ch = doc.channels.get(op.id);
      if (ch) doc.channels.set(op.id, { ...ch, ...op.patch });
      break;
    }
    case 'remove_channel': doc.channels.delete(op.id); break;
    case 'batch': op.ops.forEach(applyOp); break;
  }
}

// ---------------------------------------------------------------- WebSocket link

let ws = null;
let ready = null; // Promise resolved on first snapshot of the current connection
const pending = new Map(); // opId -> { resolve, reject, timer }
let idCounter = 0;
const newId = (prefix) =>
  `${prefix}_${Date.now().toString(36)}${(++idCounter).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

function connect() {
  if (ready) return ready;
  ready = new Promise((resolve, reject) => {
    const sock = new WebSocket(WS_URL);
    ws = sock;
    const failTimer = setTimeout(() => {
      sock.terminate();
      reject(new Error(`Keine Antwort vom CAD-Backend unter ${WS_URL} (kein snapshot).`));
    }, 5000);

    sock.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      switch (msg.type) {
        case 'snapshot':
          doc.revision = msg.document.revision;
          doc.components = new Map(msg.document.components.map((c) => [c.id, c]));
          doc.channels = new Map(msg.document.channels.map((c) => [c.id, c]));
          doc.violations = msg.violations ?? [];
          clearTimeout(failTimer);
          resolve();
          break;
        case 'op_applied': {
          applyOp(msg.op);
          doc.revision = msg.revision;
          if (msg.violations) doc.violations = msg.violations;
          const p = msg.opId && pending.get(msg.opId);
          if (p) { pending.delete(msg.opId); clearTimeout(p.timer); p.resolve(msg); }
          break;
        }
        case 'DRC_FAILED':
        case 'error': {
          const p = msg.opId && pending.get(msg.opId);
          if (p) { pending.delete(msg.opId); clearTimeout(p.timer); p.reject(drcError(msg)); }
          break;
        }
        case 'drc_report':
          doc.violations = msg.violations ?? [];
          break;
      }
    });
    sock.on('error', (err) => {
      clearTimeout(failTimer);
      reject(new Error(`CAD-Backend nicht erreichbar (${WS_URL}): ${err.message}. Läuft "npm run mock:backend"?`));
    });
    sock.on('close', () => {
      if (ws === sock) { ws = null; ready = null; }
      for (const [id, p] of pending) { clearTimeout(p.timer); p.reject(new Error('Verbindung zum CAD-Backend getrennt.')); pending.delete(id); }
    });
  });
  ready.catch(() => { ready = null; });
  return ready;
}

function drcError(msg) {
  const lines = (msg.violations ?? []).map((v) => `- [${v.code}] ${v.message} (Elemente: ${v.elementIds.join(', ')})`);
  const err = new Error(`Vom Backend abgelehnt (DRC): ${msg.message ?? ''}\n${lines.join('\n')}`.trim());
  err.violations = msg.violations;
  return err;
}

async function send(op, label) {
  await connect();
  const opId = newId('op');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(opId);
      reject(new Error('Keine Bestätigung vom Backend (Timeout).'));
    }, ACK_TIMEOUT_MS);
    pending.set(opId, { resolve, reject, timer });
    ws.send(JSON.stringify({ type: 'op', opId, baseRevision: doc.revision, op, label: `KI: ${label}`, actor: 'ai' }));
  });
}

// ---------------------------------------------------------------- helpers

/** Find a component by id or label (case-insensitive), also among components added earlier in the same batch. */
function findComponent(ref, extra = []) {
  const all = [...doc.components.values(), ...extra];
  const r = String(ref).trim().toLowerCase();
  return all.find((c) => c.id.toLowerCase() === r) ?? all.find((c) => (c.label ?? '').toLowerCase() === r);
}
function requireComponent(ref, extra) {
  const c = findComponent(ref, extra);
  if (!c) throw new Error(`Bauteil "${ref}" nicht gefunden. Vorhanden: ${[...doc.components.values()].map(fmtRef).join(', ') || '(keine)'}`);
  return c;
}
function findChannel(ref) {
  const r = String(ref).trim().toLowerCase();
  const byId = doc.channels.get(ref) ?? [...doc.channels.values()].find((ch) => ch.id.toLowerCase() === r);
  if (byId) return byId;
  // "IN1->MIX1" / "IN1-MIX1" / "IN1 MIX1"
  const m = r.split(/\s*(?:->|→|-|–|\s)\s*/).filter(Boolean);
  if (m.length === 2) {
    const a = findComponent(m[0]), b = findComponent(m[1]);
    if (a && b) {
      return [...doc.channels.values()].find(
        (ch) => (ch.sourceId === a.id && ch.targetId === b.id) || (ch.sourceId === b.id && ch.targetId === a.id),
      );
    }
  }
  return undefined;
}
function requireChannel(ref) {
  const ch = findChannel(ref);
  if (!ch) throw new Error(`Kanal "${ref}" nicht gefunden. Vorhanden: ${[...doc.channels.values()].map(fmtChannel).join('; ') || '(keine)'}`);
  return ch;
}

function nextLabel(type, extra = []) {
  const p = PREFIX[type];
  const nums = [...doc.components.values(), ...extra]
    .map((c) => (c.label ?? '').match(new RegExp(`^${p}(\\d+)$`, 'i')))
    .filter(Boolean)
    .map((m) => Number(m[1]));
  return `${p}${nums.length ? Math.max(...nums) + 1 : 1}`;
}

function buildComponent(input, extra = []) {
  const type = input.type;
  const base = { id: newId('c'), type, x: Math.round(input.x), y: Math.round(input.y), label: input.label ?? nextLabel(type, extra) };
  return type === 'mixer'
    ? { ...base, width: input.width ?? DEFAULTS.mixerWidth, height: input.height ?? DEFAULTS.mixerHeight }
    : { ...base, radius: input.radius ?? DEFAULTS.portRadius };
}

function buildChannel(input, extra = []) {
  const a = requireComponent(input.source, extra);
  const b = requireComponent(input.target, extra);
  if (a.id === b.id) throw new Error('Quelle und Ziel eines Kanals müssen verschieden sein.');
  return {
    id: newId('ch'),
    sourceId: a.id,
    targetId: b.id,
    width: input.width ?? DEFAULTS.channelWidth,
    waypoints: (input.waypoints ?? []).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })),
  };
}

const labelOf = (id) => doc.components.get(id)?.label ?? id;
const fmtRef = (c) => `${c.label ?? '?'} (${c.id})`;
function fmtComponent(c) {
  const size = c.type === 'mixer' ? `${c.width}×${c.height} µm` : `r=${c.radius} µm`;
  return `${c.label ?? '-'} [${c.type}] id=${c.id} @ (${c.x}, ${c.y}) ${size}`;
}
function fmtChannel(ch) {
  const wp = ch.waypoints.length ? ` via ${ch.waypoints.map((p) => `(${p.x},${p.y})`).join(' ')}` : '';
  return `${labelOf(ch.sourceId)} → ${labelOf(ch.targetId)} id=${ch.id} Breite ${ch.width} µm${wp}`;
}
function describeDesign() {
  const comps = [...doc.components.values()];
  const chans = [...doc.channels.values()];
  const lines = [
    `Revision ${doc.revision} · ${comps.length} Bauteile · ${chans.length} Kanäle`,
    '',
    'Bauteile:',
    ...(comps.length ? comps.map((c) => `  ${fmtComponent(c)}`) : ['  (keine)']),
    'Kanäle:',
    ...(chans.length ? chans.map((ch) => `  ${fmtChannel(ch)}`) : ['  (keine)']),
  ];
  if (comps.length) {
    const xs = comps.map((c) => c.x), ys = comps.map((c) => c.y);
    lines.push('', `Ausdehnung (Mittelpunkte): x ${Math.min(...xs)}…${Math.max(...xs)} µm, y ${Math.min(...ys)}…${Math.max(...ys)} µm`);
  }
  if (doc.violations.length) {
    lines.push('', 'DRC-Hinweise:', ...doc.violations.map((v) => `  [${v.severity}] ${v.code}: ${v.message}`));
  }
  return lines.join('\n');
}

const ok = (text) => ({ content: [{ type: 'text', text }] });
const fail = (err) => ({ content: [{ type: 'text', text: `Fehler: ${err.message ?? err}` }], isError: true });
const tool = (fn) => async (args) => {
  try { return ok(await fn(args)); } catch (err) { log(err.message); return fail(err); }
};

// ---------------------------------------------------------------- schemas

const pointSchema = z.object({ x: z.number(), y: z.number() });
const componentInput = {
  type: z.enum(['inlet', 'outlet', 'mixer']).describe('inlet = Einlass, outlet = Auslass, mixer = Mischer/Kammer'),
  x: z.number().describe('Mittelpunkt x in µm'),
  y: z.number().describe('Mittelpunkt y in µm (y wächst nach UNTEN)'),
  label: z.string().optional().describe('Name, z. B. "IN3". Standard: automatisch fortlaufend'),
  radius: z.number().positive().optional().describe('Nur Ein-/Auslass: Radius in µm (Standard 1000)'),
  width: z.number().positive().optional().describe('Nur Mischer: Breite in µm (Standard 5000)'),
  height: z.number().positive().optional().describe('Nur Mischer: Höhe in µm (Standard 2000)'),
};
const channelInput = {
  source: z.string().describe('Quell-Bauteil: Label (z. B. "IN1") oder ID'),
  target: z.string().describe('Ziel-Bauteil: Label oder ID'),
  width: z.number().positive().optional().describe('Kanalbreite in µm (Standard 100)'),
  waypoints: z.array(pointSchema).optional().describe('Optionale Knickpunkte in µm, in Reihenfolge von Quelle zu Ziel'),
};

// ---------------------------------------------------------------- server

const server = new McpServer(
  { name: 'cad-live', version: '0.1.0' },
  {
    instructions: [
      'Live-Steuerung eines Mikrofluidik-CAD (Einlässe, Auslässe, Mischer, Kanäle). Der Nutzer schreibt meist auf Deutsch.',
      'Jede Änderung erscheint sofort im geöffneten Browser-CAD und in der Timeline als „KI".',
      'Einheiten: alles in Mikrometer (µm); 1 mm = 1000 µm. Koordinaten sind Mittelpunkte, y wächst nach unten ("oben" = kleineres y).',
      'Vorgehen: Rufe zuerst get_design auf, um Labels, IDs und Positionen zu kennen. Bauteile/Kanäle können per Label (IN1, MIX1, "IN1->MIX1") statt ID referenziert werden.',
      'Für mehrere zusammengehörige Änderungen (z. B. "baue einen Y-Mischer", "füge drei Einlässe hinzu und verbinde sie") nutze apply_changes – das ist ein einziger Undo-/Timeline-Schritt.',
      'Wählt der Nutzer keine Position, platziere neue Teile sinnvoll neben dem bestehenden Layout (typischer Abstand 6000–14000 µm, Fluss von links nach rechts).',
      'Wird eine Änderung vom DRC abgelehnt, erkläre dem Nutzer den Grund auf Deutsch und schlage gültige Werte vor (min. Kanalbreite 10 µm, min. Port-Radius 100 µm im Mock).',
      'Wortschatz: Einlass/Inlet/Eingang = inlet; Auslass/Outlet/Ausgang = outlet; Mischer/Kammer/Reaktor = mixer; Kanal/Verbindung/Leitung = channel; breiter/schmaler = width; verschieben = Position ändern.',
    ].join('\n'),
  },
);

server.registerTool(
  'get_design',
  {
    title: 'Entwurf anzeigen',
    description: 'Aktuellen CAD-Entwurf lesen: alle Bauteile (Label, ID, Typ, Position, Größe), Kanäle und DRC-Hinweise. Vor Änderungen aufrufen.',
    inputSchema: {},
  },
  tool(async () => { await connect(); return describeDesign(); }),
);

server.registerTool(
  'add_component',
  {
    title: 'Bauteil hinzufügen',
    description: 'Fügt einen Einlass (inlet), Auslass (outlet) oder Mischer (mixer) hinzu. Optional direkt mit Kanälen zu bestehenden Bauteilen verbinden.',
    inputSchema: {
      ...componentInput,
      connect_from: z.array(z.string()).optional().describe('Labels/IDs, von denen ein Kanal ZUM neuen Bauteil führen soll'),
      connect_to: z.array(z.string()).optional().describe('Labels/IDs, zu denen ein Kanal VOM neuen Bauteil führen soll'),
      channel_width: z.number().positive().optional().describe('Breite der neuen Kanäle in µm'),
    },
  },
  tool(async (a) => {
    await connect();
    const comp = buildComponent(a);
    const ops = [{ kind: 'add_component', component: comp }];
    for (const src of a.connect_from ?? []) ops.push({ kind: 'add_channel', channel: buildChannel({ source: src, target: comp.id, width: a.channel_width }, [comp]) });
    for (const dst of a.connect_to ?? []) ops.push({ kind: 'add_channel', channel: buildChannel({ source: comp.id, target: dst, width: a.channel_width }, [comp]) });
    const op = ops.length === 1 ? ops[0] : { kind: 'batch', ops };
    await send(op, `${comp.label} hinzugefügt`);
    return `Hinzugefügt: ${fmtComponent(doc.components.get(comp.id) ?? comp)}${ops.length > 1 ? `\n+ ${ops.length - 1} Kanal/Kanäle` : ''}`;
  }),
);

server.registerTool(
  'update_component',
  {
    title: 'Bauteil ändern / verschieben',
    description: 'Ändert ein Bauteil: absolute Position (x/y), relative Verschiebung (dx/dy), Label, Radius (Ports) oder Breite/Höhe (Mischer).',
    inputSchema: {
      ref: z.string().describe('Label oder ID des Bauteils'),
      x: z.number().optional(), y: z.number().optional(),
      dx: z.number().optional().describe('Relativ verschieben in µm (+ = rechts)'),
      dy: z.number().optional().describe('Relativ verschieben in µm (+ = nach unten)'),
      label: z.string().optional(),
      radius: z.number().positive().optional(),
      width: z.number().positive().optional(),
      height: z.number().positive().optional(),
    },
  },
  tool(async (a) => {
    await connect();
    const c = requireComponent(a.ref);
    const patch = {};
    if (a.x !== undefined || a.dx !== undefined) patch.x = Math.round((a.x ?? c.x) + (a.dx ?? 0));
    if (a.y !== undefined || a.dy !== undefined) patch.y = Math.round((a.y ?? c.y) + (a.dy ?? 0));
    if (a.label !== undefined) patch.label = a.label;
    if (c.type === 'mixer') {
      if (a.width !== undefined) patch.width = a.width;
      if (a.height !== undefined) patch.height = a.height;
      if (a.radius !== undefined) throw new Error('Mischer haben keinen Radius – nutze width/height.');
    } else {
      if (a.radius !== undefined) patch.radius = a.radius;
      if (a.width !== undefined || a.height !== undefined) throw new Error('Ein-/Auslässe haben keine Breite/Höhe – nutze radius.');
    }
    if (!Object.keys(patch).length) throw new Error('Keine Änderung angegeben.');
    await send({ kind: 'update_component', id: c.id, patch }, `${c.label ?? c.id} geändert`);
    return `Geändert: ${fmtComponent(doc.components.get(c.id))}`;
  }),
);

server.registerTool(
  'remove_component',
  {
    title: 'Bauteil löschen',
    description: 'Löscht ein Bauteil (Label oder ID). Angeschlossene Kanäle werden mitgelöscht.',
    inputSchema: { ref: z.string() },
  },
  tool(async ({ ref }) => {
    await connect();
    const c = requireComponent(ref);
    const n = [...doc.channels.values()].filter((ch) => ch.sourceId === c.id || ch.targetId === c.id).length;
    await send({ kind: 'remove_component', id: c.id }, `${c.label ?? c.id} gelöscht`);
    return `Gelöscht: ${fmtRef(c)}${n ? ` und ${n} angeschlossene(r) Kanal/Kanäle` : ''}`;
  }),
);

server.registerTool(
  'add_channel',
  {
    title: 'Kanal hinzufügen',
    description: 'Verbindet zwei Bauteile mit einem Kanal (optional mit Breite und Knickpunkten).',
    inputSchema: channelInput,
  },
  tool(async (a) => {
    await connect();
    const ch = buildChannel(a);
    await send({ kind: 'add_channel', channel: ch }, `Kanal ${labelOf(ch.sourceId)}→${labelOf(ch.targetId)}`);
    return `Hinzugefügt: ${fmtChannel(ch)}`;
  }),
);

server.registerTool(
  'update_channel',
  {
    title: 'Kanal ändern',
    description: 'Ändert Breite, Knickpunkte oder Endpunkte eines Kanals. ref = Kanal-ID oder "QUELLE->ZIEL" (z. B. "IN1->MIX1"). ref "*" ändert ALLE Kanäle (z. B. "alle Kanäle breiter"). scale multipliziert die Breite.',
    inputSchema: {
      ref: z.string(),
      width: z.number().positive().optional().describe('Neue absolute Breite in µm'),
      scale: z.number().positive().optional().describe('Breite multiplizieren, z. B. 1.5 = 50 % breiter, 0.5 = halb so breit'),
      waypoints: z.array(pointSchema).optional().describe('Neue Knickpunkte (ersetzt alle); [] = gerade Verbindung'),
      source: z.string().optional(),
      target: z.string().optional(),
    },
  },
  tool(async (a) => {
    await connect();
    const targets = a.ref.trim() === '*' ? [...doc.channels.values()] : [requireChannel(a.ref)];
    if (!targets.length) throw new Error('Keine Kanäle vorhanden.');
    const ops = targets.map((ch) => {
      const patch = {};
      if (a.width !== undefined) patch.width = Math.round(a.width);
      else if (a.scale !== undefined) patch.width = Math.max(1, Math.round(ch.width * a.scale));
      if (a.waypoints) patch.waypoints = a.waypoints.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
      if (a.source) patch.sourceId = requireComponent(a.source).id;
      if (a.target) patch.targetId = requireComponent(a.target).id;
      if (!Object.keys(patch).length) throw new Error('Keine Änderung angegeben.');
      return { kind: 'update_channel', id: ch.id, patch };
    });
    await send(ops.length === 1 ? ops[0] : { kind: 'batch', ops }, targets.length > 1 ? `${targets.length} Kanäle geändert` : `Kanal ${labelOf(targets[0].sourceId)}→${labelOf(targets[0].targetId)} geändert`);
    return `Geändert:\n${targets.map((ch) => `  ${fmtChannel(doc.channels.get(ch.id))}`).join('\n')}`;
  }),
);

server.registerTool(
  'remove_channel',
  {
    title: 'Kanal löschen',
    description: 'Löscht einen Kanal. ref = Kanal-ID oder "QUELLE->ZIEL".',
    inputSchema: { ref: z.string() },
  },
  tool(async ({ ref }) => {
    await connect();
    const ch = requireChannel(ref);
    await send({ kind: 'remove_channel', id: ch.id }, `Kanal ${labelOf(ch.sourceId)}→${labelOf(ch.targetId)} gelöscht`);
    return `Gelöscht: ${fmtChannel(ch)}`;
  }),
);

const changeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add_component'), ...componentInput }),
  z.object({
    action: z.literal('update_component'), ref: z.string(),
    x: z.number().optional(), y: z.number().optional(), dx: z.number().optional(), dy: z.number().optional(),
    label: z.string().optional(), radius: z.number().positive().optional(), width: z.number().positive().optional(), height: z.number().positive().optional(),
  }),
  z.object({ action: z.literal('remove_component'), ref: z.string() }),
  z.object({ action: z.literal('add_channel'), ...channelInput }),
  z.object({
    action: z.literal('update_channel'), ref: z.string(),
    width: z.number().positive().optional(), waypoints: z.array(pointSchema).optional(),
  }),
  z.object({ action: z.literal('remove_channel'), ref: z.string() }),
  z.object({ action: z.literal('clear_all') }),
]);

server.registerTool(
  'apply_changes',
  {
    title: 'Mehrere Änderungen auf einmal',
    description:
      'Führt mehrere Änderungen als EINEN atomaren Schritt aus (eine Timeline-/Undo-Einheit). Ideal für ganze Strukturen ("baue einen Y-Mischer", "neues Layout"). ' +
      'Neu hinzugefügte Bauteile können in späteren Schritten über ihr Label referenziert werden – vergib dafür eigene Labels. ' +
      'action "clear_all" löscht den gesamten Entwurf (nur auf ausdrücklichen Wunsch).',
    inputSchema: {
      summary: z.string().describe('Kurze deutsche Beschreibung für die Timeline, z. B. "Y-Mischer gebaut"'),
      changes: z.array(changeSchema).min(1),
    },
  },
  tool(async ({ summary, changes }) => {
    await connect();
    const added = [];
    const removed = new Set();
    const ops = [];
    for (const c of changes) {
      switch (c.action) {
        case 'add_component': {
          const comp = buildComponent(c, added);
          added.push(comp);
          ops.push({ kind: 'add_component', component: comp });
          break;
        }
        case 'update_component': {
          const comp = requireComponent(c.ref, added);
          const patch = {};
          if (c.x !== undefined || c.dx !== undefined) patch.x = Math.round((c.x ?? comp.x) + (c.dx ?? 0));
          if (c.y !== undefined || c.dy !== undefined) patch.y = Math.round((c.y ?? comp.y) + (c.dy ?? 0));
          for (const k of ['label', 'radius', 'width', 'height']) if (c[k] !== undefined) patch[k] = c[k];
          ops.push({ kind: 'update_component', id: comp.id, patch });
          break;
        }
        case 'remove_component': {
          const comp = requireComponent(c.ref, added);
          removed.add(comp.id);
          ops.push({ kind: 'remove_component', id: comp.id });
          break;
        }
        case 'add_channel':
          ops.push({ kind: 'add_channel', channel: buildChannel(c, added) });
          break;
        case 'update_channel': {
          const ch = requireChannel(c.ref);
          const patch = {};
          if (c.width !== undefined) patch.width = Math.round(c.width);
          if (c.waypoints) patch.waypoints = c.waypoints;
          ops.push({ kind: 'update_channel', id: ch.id, patch });
          break;
        }
        case 'remove_channel':
          ops.push({ kind: 'remove_channel', id: requireChannel(c.ref).id });
          break;
        case 'clear_all':
          for (const comp of doc.components.values()) ops.push({ kind: 'remove_component', id: comp.id });
          for (const ch of doc.channels.values()) ops.push({ kind: 'remove_channel', id: ch.id });
          break;
      }
    }
    await send({ kind: 'batch', ops }, summary);
    return `${summary} – ${ops.length} Operation(en) angewendet.\n\n${describeDesign()}`;
  }),
);

server.registerTool(
  'export_svg',
  {
    title: 'SVG exportieren',
    description: 'Holt den aktuellen Entwurf als SVG vom Backend (z. B. um das Layout zu prüfen oder zu speichern).',
    inputSchema: {},
  },
  tool(async () => {
    const res = await fetch(`${API_BASE}/api/export/svg`);
    if (!res.ok) throw new Error(`Export fehlgeschlagen: HTTP ${res.status}`);
    return await res.text();
  }),
);

server.registerTool(
  'ping',
  {
    title: 'Verbindung prüfen',
    description: 'Prüft, ob das CAD-Backend erreichbar ist.',
    inputSchema: {},
  },
  tool(async () => {
    const t = Date.now();
    await connect();
    return `pong – verbunden mit ${WS_URL}, Revision ${doc.revision}, ${Date.now() - t} ms`;
  }),
);

await server.connect(new StdioServerTransport());
log(`bereit (Backend: ${WS_URL})`);
connect().catch((err) => log(err.message)); // warm up; tools reconnect on demand
