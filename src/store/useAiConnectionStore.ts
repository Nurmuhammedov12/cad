import { create } from 'zustand';
import { aiService } from '../services/aiService';
import {
  AiServiceError,
  type AiConnectConfig,
  type AiConnectionStatus,
  type AiMode,
  type AiProviderInfo,
  type AiService,
  type AiStatusResponse,
  type McpEndpointInfo,
  type ProviderId,
} from '../types/ai';

export interface AiConnectionState {
  provider: ProviderId | null;
  model: string | null;
  mode: AiMode | null;
  status: AiConnectionStatus;
  lastLatencyMs: number | null;
  error: string | null;
  mcp: McpEndpointInfo | null;

  providers: AiProviderInfo[] | null;
  providersLoading: boolean;
  providersError: string | null;

  modalOpen: boolean;

  connect: (config: AiConnectConfig) => Promise<void>;
  disconnect: () => Promise<void>;
  checkStatus: () => Promise<void>;
  loadProviders: () => Promise<void>;
  openModal: () => void;
  closeModal: () => void;
}

const errorMessage = (e: unknown): string =>
  e instanceof AiServiceError ? e.message : e instanceof Error ? e.message : 'Unbekannter Fehler';

export function createAiConnectionStore(service: AiService) {
  let ticket = 0;

  return create<AiConnectionState>()((set, get) => {
    const apply = (r: AiStatusResponse) =>
      set((s) => ({
        provider: r.provider,
        model: r.model,
        mode: r.mode,
        status: r.status,
        lastLatencyMs: r.latencyMs,
        error: r.status === 'error' ? (r.error ?? 'Verbindung fehlgeschlagen') : null,
        mcp: r.mcp ?? s.mcp,
      }));

    return {
      provider: null,
      model: null,
      mode: null,
      status: 'disconnected',
      lastLatencyMs: null,
      error: null,
      mcp: null,
      providers: null,
      providersLoading: false,
      providersError: null,
      modalOpen: false,

      connect: async (config) => {
        const mine = ++ticket;
        set({
          provider: config.provider,
          model: config.model ?? null,
          mode: config.mode,
          status: 'connecting',
          error: null,
          lastLatencyMs: null,
        });
        try {
          const r = await service.connect(config);
          if (mine !== ticket) return;
          apply(r);
        } catch (e) {
          if (mine !== ticket) return;
          set({ status: 'error', error: errorMessage(e), lastLatencyMs: null });
        }
      },

      disconnect: async () => {
        const mine = ++ticket;
        set({ status: 'connecting', error: null });
        let failure: string | null = null;
        try {
          await service.disconnect();
        } catch (e) {
          failure = errorMessage(e);
        }
        if (mine !== ticket) return;
        set({
          provider: null,
          model: null,
          mode: null,
          status: 'disconnected',
          lastLatencyMs: null,
          error: failure ? `Lokal getrennt, Backend nicht informiert: ${failure}` : null,
        });
      },

      checkStatus: async () => {
        if (get().status === 'connecting') return;
        const mine = ticket;
        try {
          const r = await service.getStatus();
          if (mine !== ticket || get().status === 'connecting') return;
          apply(r);
        } catch (e) {
          if (mine !== ticket) return;
          if (get().status === 'connected') set({ status: 'error', error: errorMessage(e), lastLatencyMs: null });
        }
      },

      loadProviders: async () => {
        if (get().providersLoading) return;
        set({ providersLoading: true, providersError: null });
        try {
          const r = await service.getProviders();
          set({ providers: r.providers, providersLoading: false });
        } catch (e) {
          set({ providersLoading: false, providersError: errorMessage(e) });
        }
      },

      openModal: () => set({ modalOpen: true }),
      closeModal: () => set({ modalOpen: false }),
    };
  });
}

export const useAiConnectionStore = createAiConnectionStore(aiService);

export const selectAiReady = (s: AiConnectionState): boolean => s.status === 'connected';

export const selectChatReady = (s: AiConnectionState): boolean => s.status === 'connected' && s.mode === 'api';
