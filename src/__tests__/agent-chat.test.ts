import { beforeEach, describe, expect, it } from 'vitest';
import { routeServerMessage } from '../services/wsClient';
import { reduceAgent, setTransport, useDesignStore } from '../store/useDesignStore';
import { selectChatReady, createAiConnectionStore } from '../store/useAiConnectionStore';
import type { AiService } from '../types/ai';
import { isServerMessage } from '../types/schema';

beforeEach(() => {
  useDesignStore.setState({ prompts: [], connection: 'open' });
  setTransport(() => true);
});

describe('agent events in the chat', () => {
  it('sendPrompt creates a running agent entry', () => {
    expect(useDesignStore.getState().sendPrompt('  Lege einen Einlass an ')).toBe(true);
    const [p] = useDesignStore.getState().prompts;
    expect(p).toMatchObject({ text: 'Lege einen Einlass an', status: 'sent', agent: { status: 'running', steps: [] } });
  });

  it('a prompt that could not be sent has no agent run', () => {
    setTransport(null);
    useDesignStore.getState().sendPrompt('hallo');
    expect(useDesignStore.getState().prompts[0]).toMatchObject({ status: 'failed' });
    expect(useDesignStore.getState().prompts[0]!.agent).toBeUndefined();
  });

  it('folds events into steps: text, tool call + matching result, done', () => {
    let run = reduceAgent(undefined, { kind: 'started', provider: 'anthropic', model: 'm' });
    run = reduceAgent(run, { kind: 'tool_call', name: 'add_component', summary: '{}' });
    run = reduceAgent(run, { kind: 'tool_call', name: 'add_component', summary: '{"b":1}' });
    run = reduceAgent(run, { kind: 'tool_result', name: 'add_component', ok: true, summary: 'erster' });
    run = reduceAgent(run, { kind: 'tool_result', name: 'add_component', ok: false, summary: 'zweiter' });
    run = reduceAgent(run, { kind: 'text', text: 'Fertig.' });
    run = reduceAgent(run, { kind: 'done', steps: 3, reason: 'end' });
    expect(run.status).toBe('done');
    expect(run.message).toBeUndefined();
    expect(run.steps).toEqual([
      { kind: 'tool', name: 'add_component', summary: '{}', result: { ok: true, summary: 'erster' } },
      { kind: 'tool', name: 'add_component', summary: '{"b":1}', result: { ok: false, summary: 'zweiter' } },
      { kind: 'text', text: 'Fertig.' },
    ]);
  });

  it('flags the step limit and errors', () => {
    expect(reduceAgent(undefined, { kind: 'done', steps: 15, reason: 'max_steps' }).message).toMatch(/Schrittlimit/);
    expect(reduceAgent(undefined, { kind: 'error', message: 'Schlüssel abgelehnt' })).toMatchObject({ status: 'error', message: 'Schlüssel abgelehnt' });
  });

  it('routes agent_event messages to the matching prompt only', () => {
    setTransport(() => true);
    const s = useDesignStore.getState();
    s.sendPrompt('eins');
    s.sendPrompt('zwei');
    const [a, b] = useDesignStore.getState().prompts;
    const msg = { type: 'agent_event', promptId: b!.id, event: { kind: 'text', text: 'Antwort zwei' } };
    expect(isServerMessage(msg)).toBe(true);
    routeServerMessage(msg as never);
    const after = useDesignStore.getState().prompts;
    expect(after.find((p) => p.id === a!.id)!.agent!.steps).toHaveLength(0);
    expect(after.find((p) => p.id === b!.id)!.agent!.steps).toEqual([{ kind: 'text', text: 'Antwort zwei' }]);
  });

  it('ignores events for unknown prompts', () => {
    routeServerMessage({ type: 'agent_event', promptId: 'gone', event: { kind: 'done', steps: 1, reason: 'end' } } as never);
    expect(useDesignStore.getState().prompts).toEqual([]);
  });

  it('a lost connection ends a running run instead of leaving a spinner', () => {
    useDesignStore.getState().sendPrompt('läuft');
    useDesignStore.getState().setConnection('reconnecting');
    expect(useDesignStore.getState().prompts[0]!.agent).toMatchObject({ status: 'error', message: expect.stringContaining('unterbrochen') });
  });
});

describe('chat gating', () => {
  const svc: AiService = {
    getProviders: async () => ({ providers: [] }),
    connect: async (c) => ({ provider: c.provider, model: c.model ?? null, mode: c.mode, status: 'connected', latencyMs: 5, error: null }),
    disconnect: async () => ({ provider: null, model: null, mode: null, status: 'disconnected', latencyMs: null, error: null }),
    getStatus: async () => ({ provider: null, model: null, mode: null, status: 'disconnected', latencyMs: null, error: null }),
  };
  it('chat is ready only for a connected API-mode session, not for MCP mode or errors', async () => {
    const store = createAiConnectionStore(svc);
    expect(selectChatReady(store.getState())).toBe(false);
    await store.getState().connect({ provider: 'anthropic', mode: 'api', model: 'x' });
    expect(selectChatReady(store.getState())).toBe(true);
    await store.getState().connect({ provider: 'mcp', mode: 'mcp' });
    expect(selectChatReady(store.getState())).toBe(false);
    store.setState({ status: 'error', mode: 'api' });
    expect(selectChatReady(store.getState())).toBe(false);
  });
});
