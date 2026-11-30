const sameOriginWs = (): string =>
  typeof location === 'undefined'
    ? 'ws://localhost:8080/ws/design'
    : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/design`;

export const WS_URL: string =
  import.meta.env.VITE_WS_URL ?? (import.meta.env.DEV ? 'ws://localhost:8080/ws/design' : sameOriginWs());
export const API_BASE: string = import.meta.env.VITE_API_BASE ?? '';

export const USE_MOCK_AI: boolean = import.meta.env.VITE_USE_MOCK_AI === 'true';

export const MCP_ENDPOINT: string = import.meta.env.VITE_MCP_URL ?? 'http://localhost:8080/mcp';

export const DEFAULTS = {
  portRadiusUm: 1000,
  mixerWidthUm: 5000,
  mixerHeightUm: 2000,
  channelWidthUm: 100,
} as const;

export const HISTORY_LIMIT = 200;
