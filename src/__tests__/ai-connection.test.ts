import { describe, expect, it, vi } from 'vitest';
import {
  buildMcpSnippets,
  createHttpAiService,
  createMockAiService,
  isLoopbackEndpoint,
  isTrustedTransport,
  mockControl,
  parseStatus,
} from '../services/aiService';
import { createAiConnectionStore } from '../store/useAiConnectionStore';
import { AiServiceError, MODEL_ID_RE, type AiService, type AiStatusResponse } from '../types/ai';

const connectedStatus = (over: Partial<AiStatusResponse> = {}): AiStatusResponse => ({
  provider: 'anthropic',
  model: 'claude-sonnet-5-5',
  mode: 'api',
  status: 'connected',
  latencyMs: 42,
  error: null,
  ...over,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('isTrustedTransport', () => {
  const localhostPage = { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost:5173' };
  it('allows https anywhere and http only on loopback', () => {
    expect(isTrustedTransport('', localhostPage)).toBe(true);
    expect(isTrustedTransport('', { protocol: 'https:', hostname: 'cad.example.org' })).toBe(true);
    expect(isTrustedTransport('', { protocol: 'http:', hostname: '127.0.0.1' })).toBe(true);
    expect(isTrustedTransport('', { protocol: 'http:', hostname: '192.168.1.20' })).toBe(false);
    expect(isTrustedTransport('', { protocol: 'http:', hostname: 'cad.example.org' })).toBe(false);
  });
  it('judges an absolute API base by the base, not by the page', () => {
    expect(isTrustedTransport('http://cad.example.org:8080', localhostPage)).toBe(false);
    expect(isTrustedTransport('https://cad.example.org', { protocol: 'http:', hostname: '10.0.0.5' })).toBe(true);
    expect(isTrustedTransport('http://localhost:8080', { protocol: 'http:', hostname: '10.0.0.5' })).toBe(true);
  });
  it('fails closed without a page and with a relative base', () => {
    expect(isTrustedTransport('')).toBe(false);
    expect(isTrustedTransport('/api-root')).toBe(false);
  });
  it('does not treat look-alike hosts as loopback', () => {
    expect(isTrustedTransport('http://localhost.evil.com', localhostPage)).toBe(false);
    expect(isLoopbackEndpoint('http://localhost:8080/mcp')).toBe(true);
    expect(isLoopbackEndpoint('http://cad.example.org/mcp')).toBe(false);
  });
});

describe('buildMcpSnippets', () => {
  const snippets = buildMcpSnippets({ endpoint: 'http://localhost:8080/mcp', serverName: 'microfluidics-cad' });
  it('builds the Claude Code command', () => {
    expect(snippets.find((s) => s.id === 'claude-code')?.text).toBe(
      'claude mcp add --transport http microfluidics-cad http://localhost:8080/mcp',
    );
  });
  it('builds valid JSON for the other clients', () => {
    const gemini = JSON.parse(snippets.find((s) => s.id === 'gemini-cli')?.text ?? '');
    expect(gemini.mcpServers['microfluidics-cad'].httpUrl).toBe('http://localhost:8080/mcp');
    const generic = JSON.parse(snippets.find((s) => s.id === 'generic')?.text ?? '');
    expect(generic.mcpServers['microfluidics-cad']).toEqual({ type: 'http', url: 'http://localhost:8080/mcp' });
  });
});

describe('parseStatus', () => {
  it('accepts a valid payload and normalises missing fields', () => {
    expect(parseStatus({ status: 'disconnected' })).toEqual({
      provider: null, model: null, mode: null, status: 'disconnected', latencyMs: null, error: null,
    });
  });
  it('keeps backend MCP info', () => {
    const r = parseStatus({ status: 'connected', provider: 'mcp', mode: 'mcp', mcp: { endpoint: 'http://h/mcp' } });
    expect(r.mcp).toEqual({ endpoint: 'http://h/mcp', serverName: 'microfluidics-cad' });
  });
  it('rejects unknown enums', () => {
    expect(() => parseStatus({ status: 'weird' })).toThrow(AiServiceError);
    expect(() => parseStatus({ status: 'connected', provider: 'skynet' })).toThrow(AiServiceError);
    expect(() => parseStatus(null)).toThrow(AiServiceError);
  });
});

describe('HTTP client', () => {
  const page = { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost:5173' };

  it('POSTs provider, model and key to /api/ai/connect', async () => {
    const fetchImpl = vi.fn(async () => json(connectedStatus()));
    const svc = createHttpAiService({ apiBase: '', page, fetchImpl: fetchImpl as unknown as typeof fetch });
    const r = await svc.connect({ provider: 'anthropic', mode: 'api', model: 'claude-sonnet-5-5', apiKey: 'sk-test' });
    expect(r.status).toBe('connected');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/ai/connect');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ provider: 'anthropic', mode: 'api', model: 'claude-sonnet-5-5', apiKey: 'sk-test' });
  });

  it('omits an empty key and model', async () => {
    const fetchImpl = vi.fn(async () => json(connectedStatus()));
    const svc = createHttpAiService({ apiBase: '', page, fetchImpl: fetchImpl as unknown as typeof fetch });
    await svc.connect({ provider: 'mcp', mode: 'mcp' });
    const body = JSON.parse(((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body) as string);
    expect(body).toEqual({ provider: 'mcp', mode: 'mcp' });
  });

  it('refuses to send a key over insecure http and never calls fetch', async () => {
    const fetchImpl = vi.fn();
    const svc = createHttpAiService({
      apiBase: '',
      page: { protocol: 'http:', hostname: '192.168.0.7', origin: 'http://192.168.0.7' },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(svc.connect({ provider: 'openai', mode: 'api', apiKey: 'sk-secret' })).rejects.toMatchObject({ code: 'INSECURE_TRANSPORT' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('still allows key-less connects on insecure http (server-side key)', async () => {
    const fetchImpl = vi.fn(async () => json(connectedStatus()));
    const svc = createHttpAiService({
      apiBase: '',
      page: { protocol: 'http:', hostname: '192.168.0.7', origin: 'http://192.168.0.7' },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(svc.connect({ provider: 'anthropic', mode: 'api' })).resolves.toBeTruthy();
  });

  it('maps 401 to AUTH_FAILED with the backend message', async () => {
    const svc = createHttpAiService({
      apiBase: '', page,
      fetchImpl: (async () => json({ statusCode: 401, error: 'Unauthorized', message: 'Anthropic hat den Schlüssel abgelehnt' }, 401)) as unknown as typeof fetch,
    });
    await expect(svc.connect({ provider: 'anthropic', mode: 'api', apiKey: 'x' })).rejects.toMatchObject({
      code: 'AUTH_FAILED',
      message: 'Anthropic hat den Schlüssel abgelehnt',
    });
  });

  it('maps 502 to PING_FAILED, other errors to HTTP, network failure to NETWORK', async () => {
    const mk = (f: () => Promise<Response>) => createHttpAiService({ apiBase: '', page, fetchImpl: f as unknown as typeof fetch });
    await expect(mk(async () => json({ message: 'ping down' }, 502)).getStatus()).rejects.toMatchObject({ code: 'PING_FAILED', message: 'ping down' });
    await expect(mk(async () => json({}, 500)).getStatus()).rejects.toMatchObject({ code: 'HTTP', httpStatus: 500 });
    await expect(mk(async () => { throw new TypeError('Failed to fetch'); }).getStatus()).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('times out hanging requests', async () => {
    const svc = createHttpAiService({
      apiBase: '', page, timeoutMs: 20,
      fetchImpl: ((_u: string, init: RequestInit) =>
        new Promise((_res, rej) => init.signal?.addEventListener('abort', () => rej(new DOMException('x', 'AbortError'))))) as unknown as typeof fetch,
    });
    await expect(svc.getStatus()).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it('rejects a malformed body', async () => {
    const svc = createHttpAiService({ apiBase: '', page, fetchImpl: (async () => json({ nope: true })) as unknown as typeof fetch });
    await expect(svc.getStatus()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});

describe('mock service', () => {
  it('lists four providers incl. MCP', async () => {
    const { providers } = await createMockAiService({ delayMs: 0 }).getProviders();
    expect(providers.map((p) => p.id)).toEqual(['anthropic', 'google', 'openai', 'mcp']);
  });
  it('requires a key where the server has none, rejects "bad…" keys, accepts others', async () => {
    const svc = createMockAiService({ delayMs: 0 });
    await expect(svc.connect({ provider: 'google', mode: 'api', model: 'gemini-3.8-flash' })).rejects.toMatchObject({ code: 'AUTH_FAILED' });
    await expect(svc.connect({ provider: 'google', mode: 'api', apiKey: 'bad-key' })).rejects.toMatchObject({ code: 'AUTH_FAILED' });
    const ok = await svc.connect({ provider: 'google', mode: 'api', model: 'gemini-3.8-flash', apiKey: 'good' });
    expect(ok).toMatchObject({ provider: 'google', model: 'gemini-3.8-flash', status: 'connected' });
    expect((await svc.getStatus()).provider).toBe('google');
    expect((await svc.disconnect()).status).toBe('disconnected');
  });
  it('server-keyed provider connects without a key', async () => {
    const r = await createMockAiService({ delayMs: 0 }).connect({ provider: 'anthropic', mode: 'api' });
    expect(r).toMatchObject({ status: 'connected', model: 'claude-sonnet-5-5' });
  });
  it('MCP ping can be made to fail', async () => {
    const svc = createMockAiService({ delayMs: 0 });
    await expect(svc.connect({ provider: 'mcp', mode: 'mcp' })).resolves.toMatchObject({ status: 'connected', mode: 'mcp' });
    mockControl.mcpPingFails = true;
    try {
      await expect(svc.connect({ provider: 'mcp', mode: 'mcp' })).rejects.toMatchObject({ code: 'PING_FAILED' });
    } finally {
      mockControl.mcpPingFails = false;
    }
  });
});

describe('useAiConnectionStore', () => {
  const stub = (over: Partial<AiService> = {}): AiService => ({
    getProviders: async () => ({ providers: [] }),
    connect: async () => connectedStatus(),
    disconnect: async () => ({ ...connectedStatus(), provider: null, model: null, mode: null, status: 'disconnected', latencyMs: null }),
    getStatus: async () => connectedStatus(),
    ...over,
  });

  it('goes connecting → connected and records latency', async () => {
    const store = createAiConnectionStore(stub());
    const p = store.getState().connect({ provider: 'anthropic', mode: 'api', model: 'claude-sonnet-5-5' });
    expect(store.getState()).toMatchObject({ status: 'connecting', provider: 'anthropic', error: null });
    await p;
    expect(store.getState()).toMatchObject({ status: 'connected', lastLatencyMs: 42, model: 'claude-sonnet-5-5', error: null });
  });

  it('turns a failed connect into status "error" with the message', async () => {
    const store = createAiConnectionStore(stub({ connect: async () => { throw new AiServiceError('AUTH_FAILED', 'Schlüssel abgelehnt'); } }));
    await store.getState().connect({ provider: 'openai', mode: 'api', apiKey: 'x' });
    expect(store.getState()).toMatchObject({ status: 'error', error: 'Schlüssel abgelehnt', lastLatencyMs: null });
  });

  it('treats a 200 answer with status "error" as an error', async () => {
    const store = createAiConnectionStore(stub({ connect: async () => connectedStatus({ status: 'error', error: 'Ping timeout' }) }));
    await store.getState().connect({ provider: 'mcp', mode: 'mcp' });
    expect(store.getState()).toMatchObject({ status: 'error', error: 'Ping timeout' });
  });

  it('never keeps the API key in state', async () => {
    const store = createAiConnectionStore(stub());
    await store.getState().connect({ provider: 'anthropic', mode: 'api', apiKey: 'sk-very-secret' });
    expect(JSON.stringify(store.getState())).not.toContain('sk-very-secret');
  });

  it('ignores a stale response when a newer connect has started', async () => {
    let release!: (s: AiStatusResponse) => void;
    const slow = new Promise<AiStatusResponse>((r) => (release = r));
    let call = 0;
    const store = createAiConnectionStore(stub({ connect: () => (call++ === 0 ? slow : Promise.resolve(connectedStatus({ provider: 'google', model: 'gemini-pro' }))) }));
    const first = store.getState().connect({ provider: 'anthropic', mode: 'api' });
    await store.getState().connect({ provider: 'google', mode: 'api', model: 'gemini-pro' });
    release(connectedStatus({ provider: 'anthropic' }));
    await first;
    expect(store.getState().provider).toBe('google');
  });

  it('disconnect clears the session even if the backend call fails, and says so', async () => {
    const store = createAiConnectionStore(stub({ disconnect: async () => { throw new AiServiceError('NETWORK', 'Backend nicht erreichbar'); } }));
    await store.getState().connect({ provider: 'anthropic', mode: 'api' });
    await store.getState().disconnect();
    expect(store.getState()).toMatchObject({ provider: null, status: 'disconnected' });
    expect(store.getState().error).toContain('Backend nicht informiert');
  });

  it('checkStatus: silent when nothing was connected, error when a live connection drops', async () => {
    const down = stub({ getStatus: async () => { throw new AiServiceError('NETWORK', 'weg'); } });
    const idle = createAiConnectionStore(down);
    await idle.getState().checkStatus();
    expect(idle.getState()).toMatchObject({ status: 'disconnected', error: null });

    let fail = false;
    const live = createAiConnectionStore(stub({ getStatus: async () => { if (fail) throw new AiServiceError('NETWORK', 'weg'); return connectedStatus(); } }));
    await live.getState().connect({ provider: 'anthropic', mode: 'api' });
    fail = true;
    await live.getState().checkStatus();
    expect(live.getState()).toMatchObject({ status: 'error', error: 'weg' });
  });

  it('checkStatus does not clobber an in-flight connect', async () => {
    const getStatus = vi.fn(async () => connectedStatus({ status: 'disconnected', provider: null }));
    let release!: (s: AiStatusResponse) => void;
    const store = createAiConnectionStore(stub({ getStatus, connect: () => new Promise((r) => (release = r)) }));
    const p = store.getState().connect({ provider: 'anthropic', mode: 'api' });
    await store.getState().checkStatus();
    expect(getStatus).not.toHaveBeenCalled();
    release(connectedStatus());
    await p;
    expect(store.getState().status).toBe('connected');
  });

  it('loads providers and reports failures', async () => {
    const ok = createAiConnectionStore(stub({ getProviders: async () => ({ providers: [{ id: 'mcp', label: 'MCP', mode: 'mcp', models: [], defaultModel: null, serverKeyConfigured: false }] }) }));
    await ok.getState().loadProviders();
    expect(ok.getState().providers).toHaveLength(1);
    const bad = createAiConnectionStore(stub({ getProviders: async () => { throw new AiServiceError('HTTP', 'HTTP 404', 404); } }));
    await bad.getState().loadProviders();
    expect(bad.getState()).toMatchObject({ providers: null, providersError: 'HTTP 404', providersLoading: false });
  });
});

describe('custom model ids', () => {
  it('accepts well-formed ids and rejects anything that could break a URL or header', () => {
    for (const ok of ['gemini-3.8-flash', 'claude-sonnet-5-5', 'gpt-6.2-sol', 'ft:gpt-6:org:name:abc', 'm1']) expect(MODEL_ID_RE.test(ok)).toBe(true);
    for (const bad of ['', ' x', 'a b', '../x', 'a/b', '-x', 'm?x=1', 'm#f', '%2e', 'x'.repeat(129)]) expect(MODEL_ID_RE.test(bad)).toBe(false);
  });
});
