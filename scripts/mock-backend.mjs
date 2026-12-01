#!/usr/bin/env node
import http from 'node:http';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT ?? 8080);
const AI_DEMO = process.argv.includes('--ai-demo');
const MIN_CHANNEL_WIDTH = 10;
const MIN_PORT_RADIUS = 100;

const components = new Map();
const channels = new Map();
let revision = 1;

for (const c of [
  { id: 'c_in1', type: 'inlet', x: 0, y: 0, radius: 1000, label: 'IN1' },
  { id: 'c_in2', type: 'inlet', x: 0, y: 8000, radius: 1000, label: 'IN2' },
  { id: 'c_mix1', type: 'mixer', x: 12000, y: 4000, width: 6000, height: 2000, label: 'MIX1' },
  { id: 'c_out1', type: 'outlet', x: 26000, y: 4000, radius: 1000, label: 'OUT1' },
]) components.set(c.id, c);
for (const ch of [
  { id: 'ch_1', sourceId: 'c_in1', targetId: 'c_mix1', width: 200, waypoints: [{ x: 6000, y: 0 }, { x: 6000, y: 4000 }] },
  { id: 'ch_2', sourceId: 'c_in2', targetId: 'c_mix1', width: 200, waypoints: [{ x: 6000, y: 8000 }, { x: 6000, y: 4000 }] },
  { id: 'ch_3', sourceId: 'c_mix1', targetId: 'c_out1', width: 100, waypoints: [] },
]) channels.set(ch.id, ch);

function applyOp(op) {
  switch (op.kind) {
    case 'add_component': components.set(op.component.id, op.component); break;
    case 'update_component': if (components.has(op.id)) components.set(op.id, { ...components.get(op.id), ...op.patch }); break;
    case 'remove_component':
      components.delete(op.id);
      for (const ch of [...channels.values()]) if (ch.sourceId === op.id || ch.targetId === op.id) channels.delete(ch.id);
      break;
    case 'add_channel': channels.set(op.channel.id, op.channel); break;
    case 'update_channel': if (channels.has(op.id)) channels.set(op.id, { ...channels.get(op.id), ...op.patch }); break;
    case 'remove_channel': channels.delete(op.id); break;
    case 'batch': op.ops.forEach(applyOp); break;
  }
}

function checkDrc(op) {
  const violations = [];
  const touched = (o) => (o.kind === 'batch' ? o.ops.flatMap(touched) : [o.id ?? o.component?.id ?? o.channel?.id]);
  const ids = new Set(touched(op));
  const backup = [new Map(components), new Map(channels)];
  applyOp(op);
  for (const id of ids) {
    const ch = channels.get(id);
    if (ch && ch.width < MIN_CHANNEL_WIDTH) {
      const a = components.get(ch.sourceId);
      violations.push({ code: 'MIN_CHANNEL_WIDTH', severity: 'error', message: `Kanalbreite ${ch.width} µm unterschreitet das Minimum von ${MIN_CHANNEL_WIDTH} µm`, elementIds: [id], value: ch.width, limit: MIN_CHANNEL_WIDTH, location: a && { x: a.x, y: a.y } });
    }
    const c = components.get(id);
    if (c && c.type !== 'mixer' && c.radius < MIN_PORT_RADIUS) {
      violations.push({ code: 'PORT_TOO_SMALL', severity: 'error', message: `Port-Radius ${c.radius} µm ist zu klein zum Stanzen (min. ${MIN_PORT_RADIUS} µm)`, elementIds: [id], value: c.radius, limit: MIN_PORT_RADIUS, location: { x: c.x, y: c.y } });
    }
  }
  components.clear(); backup[0].forEach((v, k) => components.set(k, v));
  channels.clear(); backup[1].forEach((v, k) => channels.set(k, v));
  return violations;
}

function rectRing(a, b, w) {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * (w / 2), ny = (dx / len) * (w / 2);
  return [[a.x + nx, a.y + ny], [b.x + nx, b.y + ny], [b.x - nx, b.y - ny], [a.x - nx, a.y - ny]];
}
function geometry(ids) {
  const polygons = [];
  for (const id of ids ?? channels.keys()) {
    const ch = channels.get(id);
    const a = ch && components.get(ch.sourceId), b = ch && components.get(ch.targetId);
    if (ch && a && b && ch.waypoints.length === 0) polygons.push({ ownerId: id, kind: 'channel', rings: [rectRing(a, b, ch.width)] });
  }
  return { polygons };
}
const dirtyIds = (op) => {
  const direct = (o) => (o.kind === 'batch' ? o.ops.flatMap(direct) : [o.id ?? o.component?.id ?? o.channel?.id]);
  const ids = new Set(direct(op));
  for (const ch of channels.values()) if (ids.has(ch.sourceId) || ids.has(ch.targetId)) ids.add(ch.id);
  return [...ids];
};
const snapshot = () => ({ type: 'snapshot', document: { version: 0, revision, components: [...components.values()], channels: [...channels.values()], geometry: geometry() }, timeline: [], violations: [] });

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (url.pathname === '/api/fixture') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(snapshot().document));
  } else if (url.pathname === '/api/export/svg') {
    const circles = [...components.values()].filter((c) => c.type !== 'mixer').map((c) => `<circle cx="${c.x}" cy="${c.y}" r="${c.radius}"/>`).join('');
    const lines = [...channels.values()].map((ch) => {
      const pts = [components.get(ch.sourceId), ...ch.waypoints, components.get(ch.targetId)].map((p) => `${p.x},${p.y}`).join(' ');
      return `<polyline points="${pts}" fill="none" stroke="black" stroke-width="${ch.width}"/>`;
    }).join('');
    res.setHeader('Content-Type', 'image/svg+xml');
    res.end(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2000 -2000 32000 14000">${lines}${circles}</svg>`);
  } else {
    res.statusCode = url.pathname.startsWith('/api/') ? 501 : 404;
    res.end('not implemented in mock');
  }
});

const wss = new WebSocketServer({ server, path: '/ws/design' });
const send = (ws, msg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));
const broadcast = (msg, except, exceptMsg) => wss.clients.forEach((c) => send(c, c === except && exceptMsg ? exceptMsg : msg));

function commit(op, { actor, label, sender, opId }) {
  const dirty = (applyOp(op), dirtyIds(op));
  revision += 1;
  const base = { type: 'op_applied', actor, op, revision, label, timestamp: Date.now(), geometry: geometry(dirty), violations: [] };
  wss.clients.forEach((c) => send(c, c === sender ? { ...base, opId } : base));
  console.log(`[mock] r${revision} ${actor}: ${label ?? op.kind}`);
}

function aiRespond(text) {
  const t = text.toLowerCase();
  const factor = t.includes('schmal') ? 0.8 : t.includes('breit') ? 1.25 : null;
  if (!factor) return console.log(`[mock] AI cannot handle prompt: "${text}"`);
  const ops = [...channels.values()].map((ch) => ({ kind: 'update_channel', id: ch.id, patch: { width: Math.max(MIN_CHANNEL_WIDTH, Math.round(ch.width * factor)) } }));
  setTimeout(() => commit({ kind: 'batch', ops }, { actor: 'ai', label: `KI: Kanäle ${factor < 1 ? 'schmaler' : 'breiter'}` }), 600);
}

wss.on('connection', (ws) => {
  console.log('[mock] client connected');
  send(ws, snapshot());

  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    if (msg.type === 'op') {
      const violations = checkDrc(msg.op);
      if (violations.some((v) => v.severity === 'error')) {
        console.log(`[mock] DRC_FAILED ${violations.map((v) => v.code).join(',')}`);
        return send(ws, { type: 'DRC_FAILED', opId: msg.opId, revision, message: violations[0].message, violations });
      }
      commit(msg.op, { actor: msg.actor === 'ai' ? 'ai' : 'human', label: msg.label, sender: ws, opId: msg.opId });
    } else if (msg.type === 'prompt') {
      aiRespond(msg.text);
    }
  });

  if (AI_DEMO) {
    setTimeout(() => {
      const id = `c_ai${revision}`;
      commit({ kind: 'batch', ops: [
        { kind: 'add_component', component: { id, type: 'outlet', x: 26000, y: 9000, radius: 1000, label: 'OUT2' } },
        { kind: 'add_channel', channel: { id: `ch_ai${revision}`, sourceId: 'c_mix1', targetId: id, width: 150, waypoints: [{ x: 18000, y: 9000 }] } },
      ] }, { actor: 'ai', label: 'KI: zweiten Auslass ergänzt' });
    }, 6000);
  }
});

server.listen(PORT, () => console.log(`[mock] backend on http://localhost:${PORT}  (ws path /ws/design)${AI_DEMO ? '  [ai-demo]' : ''}`));
