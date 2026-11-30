import { WS_URL } from '../config';
import { type DesignState, setTransport, useDesignStore } from '../store/useDesignStore';
import { type ClientMessage, type ServerMessage, isServerMessage } from '../types/schema';
import type { StoreApi } from 'zustand';

type StoreLike = Pick<StoreApi<DesignState>, 'getState'>;

export interface WsClientOptions {
  url?: string;
  minDelayMs?: number;
  maxDelayMs?: number;
  factor?: number;
  WebSocketImpl?: typeof WebSocket;
  store?: StoreLike;
}

export function routeServerMessage(msg: ServerMessage, store: StoreLike = useDesignStore): void {
  const s = store.getState();
  switch (msg.type) {
    case 'snapshot':
      s.receiveSnapshot(msg);
      break;
    case 'op_applied':
      if (msg.opId && s.pending[msg.opId]) s.receiveAck(msg);
      else s.receiveRemoteOp(msg);
      break;
    case 'DRC_FAILED':
      s.receiveDrcFailure(msg);
      break;
    case 'geometry':
      s.receiveGeometry(msg.geometry);
      break;
    case 'drc_report':
      s.setViolations(msg.violations);
      break;
    case 'agent_event':
      s.receiveAgentEvent(msg.promptId, msg.event);
      break;
    case 'error':
      if (msg.opId && s.pending[msg.opId]) s.receiveDrcFailure({ opId: msg.opId, message: msg.message, violations: [] });
      else console.warn('[ws] server error:', msg.message);
      break;
  }
}

export class DesignSocketClient {
  private readonly url: string;
  private readonly minDelay: number;
  private readonly maxDelay: number;
  private readonly factor: number;
  private readonly WS: typeof WebSocket;
  private readonly store: StoreLike;

  private socket: WebSocket | null = null;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;

  constructor(options: WsClientOptions = {}) {
    this.url = options.url ?? WS_URL;
    this.minDelay = options.minDelayMs ?? 500;
    this.maxDelay = options.maxDelayMs ?? 10_000;
    this.factor = options.factor ?? 2;
    this.WS = options.WebSocketImpl ?? globalThis.WebSocket;
    this.store = options.store ?? useDesignStore;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.attempt = 0;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const socket = this.socket;
    this.socket = null;
    setTransport(null);
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      socket.close();
    }
    this.store.getState().setConnection('closed');
  }

  send = (msg: ClientMessage): boolean => {
    if (this.socket?.readyState !== this.WS.OPEN) return false;
    this.socket.send(JSON.stringify(msg));
    return true;
  };

  private open(): void {
    const state = this.store.getState();
    state.setConnection(this.attempt === 0 ? 'connecting' : 'reconnecting');

    const socket = new this.WS(this.url);
    this.socket = socket;

    socket.onopen = () => {
      this.attempt = 0;
      setTransport(this.send);
      this.store.getState().setConnection('open');
    };

    socket.onmessage = (event: MessageEvent) => {
      let data: unknown;
      try {
        data = JSON.parse(String(event.data));
      } catch {
        console.warn('[ws] ignoring non-JSON message');
        return;
      }
      if (!isServerMessage(data)) {
        console.warn('[ws] ignoring unknown message', data);
        return;
      }
      routeServerMessage(data, this.store);
    };

    socket.onerror = () => {
    };

    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      setTransport(null);
      if (this.stopped) return;
      this.store.getState().setConnection('reconnecting');
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    const base = Math.min(this.maxDelay, this.minDelay * this.factor ** this.attempt);
    const delay = base * (0.5 + Math.random() * 0.5);
    this.attempt += 1;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.stopped) this.open();
    }, delay);
  }
}

export const wsClient = new DesignSocketClient();
