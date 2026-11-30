import { API_BASE, MCP_ENDPOINT, USE_MOCK_AI } from '../config';
import {
  AiServiceError,
  type AiConnectionStatus,
  type AiMode,
  type AiProviderInfo,
  type AiProvidersResponse,
  type AiService,
  type AiStatusResponse,
  type McpEndpointInfo,
  type McpSnippet,
  type ProviderId,
} from '../types/ai';

export { AiServiceError } from '../types/ai';

const DEFAULT_SERVER_NAME = 'microfluidics-cad';

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?|.+\.localhost)$/i;

export function isTrustedTransport(
  apiBase: string,
  page?: { protocol: string; hostname: string; origin?: string },
): boolean {
  let target: { protocol: string; hostname: string } | undefined;
  if (apiBase) {
    try {
      const u = new URL(apiBase, page?.origin);
      target = { protocol: u.protocol, hostname: u.hostname };
    } catch {
      return false;
    }
  } else {
    target = page;
  }
  if (!target) return false;
  if (target.protocol === 'https:') return true;
  return target.protocol === 'http:' && LOOPBACK.test(target.hostname);
}

export function isLoopbackEndpoint(endpoint: string): boolean {
  try {
    return LOOPBACK.test(new URL(endpoint).hostname);
  } catch {
    return false;
  }
}

export function buildMcpSnippets(info: McpEndpointInfo): McpSnippet[] {
  const { endpoint, serverName } = info;
  return [
    {
      id: 'claude-code',
      label: 'Claude Code',
      hint: 'Einmalig im Terminal ausführen:',
      text: `claude mcp add --transport http ${serverName} ${endpoint}`,
    },
    {
      id: 'gemini-cli',
      label: 'Gemini CLI',
      hint: 'In ~/.gemini/settings.json eintragen (bzw. zusammenführen):',
      text: JSON.stringify({ mcpServers: { [serverName]: { httpUrl: endpoint } } }, null, 2),
    },
    {
      id: 'generic',
      label: 'Anderer MCP-Host',
      hint: 'Für Hosts mit Streamable-HTTP-Unterstützung (.mcp.json-Format):',
      text: JSON.stringify({ mcpServers: { [serverName]: { type: 'http', url: endpoint } } }, null, 2),
    },
  ];
}

export function fallbackMcpInfo(): McpEndpointInfo {
  return { endpoint: MCP_ENDPOINT, serverName: DEFAULT_SERVER_NAME };
}

const PROVIDER_IDS: readonly ProviderId[] = ['anthropic', 'google', 'openai', 'mcp'];
const MODES: readonly AiMode[] = ['api', 'mcp'];
const STATUSES: readonly AiConnectionStatus[] = ['disconnected', 'connecting', 'connected', 'error'];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const invalid = (what: string): never => {
  throw new AiServiceError('INVALID_RESPONSE', `Unerwartete Antwort des Backends (${what})`);
};

export function parseStatus(raw: unknown): AiStatusResponse {
  if (!isObj(raw)) return invalid('status');
  const status = raw.status;
  if (typeof status !== 'string' || !STATUSES.includes(status as AiConnectionStatus)) return invalid('status.status');
  const provider = raw.provider ?? null;
  if (provider !== null && !PROVIDER_IDS.includes(provider as ProviderId)) return invalid('status.provider');
  const mode = raw.mode ?? null;
  if (mode !== null && !MODES.includes(mode as AiMode)) return invalid('status.mode');
  const mcp = isObj(raw.mcp) && typeof raw.mcp.endpoint === 'string'
    ? {
        endpoint: raw.mcp.endpoint,
        serverName: typeof raw.mcp.serverName === 'string' ? raw.mcp.serverName : DEFAULT_SERVER_NAME,
      }
    : undefined;
  return {
    provider: provider as ProviderId | null,
    model: typeof raw.model === 'string' ? raw.model : null,
    mode: mode as AiMode | null,
    status: status as AiConnectionStatus,
    latencyMs: typeof raw.latencyMs === 'number' ? raw.latencyMs : null,
    error: typeof raw.error === 'string' ? raw.error : null,
    ...(mcp ? { mcp } : {}),
  };
}

export function parseProviders(raw: unknown): AiProvidersResponse {
  if (!isObj(raw) || !Array.isArray(raw.providers)) return invalid('providers');
  const providers: AiProviderInfo[] = raw.providers.map((p: unknown) => {
    if (!isObj(p) || !PROVIDER_IDS.includes(p.id as ProviderId) || typeof p.label !== 'string') return invalid('provider');
    const mode: AiMode = p.mode === 'mcp' ? 'mcp' : 'api';
    const models = Array.isArray(p.models)
      ? p.models.flatMap((m: unknown) =>
          isObj(m) && typeof m.id === 'string' ? [{ id: m.id, label: typeof m.label === 'string' ? m.label : m.id }] : [],
        )
      : [];
    return {
      id: p.id as ProviderId,
      label: p.label,
      mode,
      models,
      defaultModel: typeof p.defaultModel === 'string' ? p.defaultModel : (models[0]?.id ?? null),
      serverKeyConfigured: p.serverKeyConfigured === true,
    };
  });
  return { providers };
}

export interface HttpAiServiceOptions {
  apiBase?: string;
  fetchImpl?: typeof fetch;
  page?: { protocol: string; hostname: string; origin?: string };
  timeoutMs?: number;
}

export function createHttpAiService(opts: HttpAiServiceOptions = {}): AiService {
  const apiBase = opts.apiBase ?? API_BASE;
  const doFetch = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const page = opts.page ?? (typeof location !== 'undefined' ? location : undefined);
  const timeoutMs = opts.timeoutMs ?? 20_000;

  async function call(path: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, timeoutMs);
    const onAbort = () => ctrl.abort();
    signal?.addEventListener('abort', onAbort);
    try {
      let res: Response;
      try {
        res = await doFetch(`${apiBase}${path}`, { ...init, signal: ctrl.signal });
      } catch (e) {
        if (timedOut) throw new AiServiceError('TIMEOUT', 'Zeitüberschreitung – das Backend antwortet nicht.');
        if (signal?.aborted) throw e;
        throw new AiServiceError('NETWORK', 'Backend nicht erreichbar. Läuft der Server?');
      }
      if (!res.ok) throw await toError(res);
      try {
        return await res.json();
      } catch {
        return invalid(path);
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  return {
    async getProviders(signal) {
      return parseProviders(await call('/api/ai/providers', {}, signal));
    },

    async connect(config, signal) {
      if (config.apiKey && !isTrustedTransport(apiBase, page)) {
        throw new AiServiceError(
          'INSECURE_TRANSPORT',
          'API-Schlüssel werden nur über HTTPS oder an localhost gesendet. Bitte die Anwendung über HTTPS bzw. localhost öffnen.',
        );
      }
      const body = {
        provider: config.provider,
        mode: config.mode,
        ...(config.model ? { model: config.model } : {}),
        ...(config.apiKey ? { apiKey: config.apiKey } : {}),
      };
      const raw = await call(
        '/api/ai/connect',
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' },
        signal,
      );
      return parseStatus(raw);
    },

    async disconnect(signal) {
      return parseStatus(await call('/api/ai/disconnect', { method: 'POST' }, signal));
    },

    async getStatus(signal) {
      return parseStatus(await call('/api/ai/status', { cache: 'no-store' }, signal));
    },
  };
}

async function toError(res: Response): Promise<AiServiceError> {
  let message = `HTTP ${res.status}`;
  let code: string | undefined;
  try {
    const body: unknown = await res.json();
    if (isObj(body)) {
      if (typeof body.message === 'string') message = body.message;
      else if (typeof body.error === 'string') message = body.error;
      if (typeof body.code === 'string') code = body.code;
    }
  } catch {
  }
  if (code === 'AUTH_FAILED' || res.status === 401 || res.status === 403) {
    return new AiServiceError('AUTH_FAILED', message === `HTTP ${res.status}` ? 'Authentifizierung fehlgeschlagen' : message, res.status);
  }
  if (code === 'PING_FAILED' || res.status === 502 || res.status === 504) {
    return new AiServiceError('PING_FAILED', message, res.status);
  }
  return new AiServiceError('HTTP', message, res.status);
}

export interface MockControl {
  mcpPingFails: boolean;
  vendorDown: boolean;
}

export const mockControl: MockControl = { mcpPingFails: false, vendorDown: false };

const MOCK_PROVIDERS: AiProvidersResponse = {
  providers: [
    {
      id: 'anthropic',
      label: 'Anthropic Claude',
      mode: 'api',
      defaultModel: 'claude-sonnet-5-5',
      serverKeyConfigured: true,
      models: [
        { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
        { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
      ],
    },
    {
      id: 'google',
      label: 'Google Gemini',
      mode: 'api',
      defaultModel: 'gemini-3.8-flash',
      serverKeyConfigured: false,
      models: [
        { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
        { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (Preview)' },
      ],
    },
    {
      id: 'openai',
      label: 'OpenAI',
      mode: 'api',
      defaultModel: 'gpt-6.2-sol',
      serverKeyConfigured: false,
      models: [
        { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
        { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra' },
      ],
    },
    { id: 'mcp', label: 'Externer MCP-Client', mode: 'mcp', defaultModel: null, serverKeyConfigured: false, models: [] },
  ],
};

export interface MockAiServiceOptions {
  delayMs?: number;
}

export function createMockAiService(opts: MockAiServiceOptions = {}): AiService {
  const delayMs = opts.delayMs ?? 450;
  let session: AiStatusResponse = idle();

  function idle(): AiStatusResponse {
    return { provider: null, model: null, mode: null, status: 'disconnected', latencyMs: null, error: null };
  }
  const wait = (signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, delayMs);
      signal?.addEventListener('abort', () => {
        clearTimeout(t);
        reject(new DOMException('Aborted', 'AbortError'));
      });
    });
  const latency = () => Math.round(25 + Math.random() * 70);
  const withMcp = (s: AiStatusResponse): AiStatusResponse => ({ ...s, mcp: fallbackMcpInfo() });

  return {
    async getProviders(signal) {
      await wait(signal);
      return structuredClone(MOCK_PROVIDERS);
    },

    async connect(config, signal) {
      await wait(signal);
      if (config.mode === 'mcp') {
        if (mockControl.mcpPingFails) {
          session = { ...idle(), provider: 'mcp', mode: 'mcp', status: 'error', error: 'MCP-Ping fehlgeschlagen: kein Client verbunden bzw. Server nicht erreichbar.' };
          throw new AiServiceError('PING_FAILED', session.error ?? 'MCP-Ping fehlgeschlagen');
        }
        session = { provider: 'mcp', model: null, mode: 'mcp', status: 'connected', latencyMs: latency(), error: null };
        return withMcp(session);
      }
      const info = MOCK_PROVIDERS.providers.find((p) => p.id === config.provider);
      if (!info) throw new AiServiceError('HTTP', 'Unbekannter Anbieter', 400);
      const key = config.apiKey?.trim();
      if (!key && !info.serverKeyConfigured) {
        throw new AiServiceError('AUTH_FAILED', `Für ${info.label} ist kein API-Schlüssel hinterlegt – bitte einen Schlüssel eingeben.`, 401);
      }
      if (key?.toLowerCase().startsWith('bad')) {
        throw new AiServiceError('AUTH_FAILED', `${info.label} hat den API-Schlüssel abgelehnt (401).`, 401);
      }
      if (mockControl.vendorDown) {
        throw new AiServiceError('PING_FAILED', `${info.label} ist nicht erreichbar (Zeitüberschreitung).`, 504);
      }
      session = {
        provider: info.id,
        model: config.model ?? info.defaultModel,
        mode: 'api',
        status: 'connected',
        latencyMs: latency(),
        error: null,
      };
      return withMcp(session);
    },

    async disconnect(signal) {
      await wait(signal);
      session = idle();
      return withMcp(session);
    },

    async getStatus(signal) {
      await wait(signal);
      if (session.status === 'connected') {
        if (session.mode === 'mcp' && mockControl.mcpPingFails) {
          return withMcp({ ...session, status: 'error', latencyMs: null, error: 'MCP-Ping fehlgeschlagen.' });
        }
        return withMcp({ ...session, latencyMs: latency() });
      }
      return withMcp(session);
    },
  };
}

export const aiService: AiService = USE_MOCK_AI ? createMockAiService() : createHttpAiService();

if (USE_MOCK_AI && typeof window !== 'undefined') {
  (window as unknown as { __aiMock?: MockControl }).__aiMock = mockControl;
}
