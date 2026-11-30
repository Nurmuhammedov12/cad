
export type ProviderId = 'anthropic' | 'google' | 'openai' | 'mcp';

export type AiMode = 'api' | 'mcp';

export const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export type AiConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface AiModelInfo {
  id: string;
  label: string;
}

export interface AiProviderInfo {
  id: ProviderId;
  label: string;
  mode: AiMode;
  models: AiModelInfo[];
  defaultModel: string | null;
  serverKeyConfigured: boolean;
}

export interface AiProvidersResponse {
  providers: AiProviderInfo[];
}

export interface AiConnectConfig {
  provider: ProviderId;
  mode: AiMode;
  model?: string;
  apiKey?: string;
}

export interface McpEndpointInfo {
  endpoint: string;
  serverName: string;
}

export interface AiStatusResponse {
  provider: ProviderId | null;
  model: string | null;
  mode: AiMode | null;
  status: AiConnectionStatus;
  latencyMs: number | null;
  error: string | null;
  mcp?: McpEndpointInfo;
}

export type AiErrorCode =
  | 'AUTH_FAILED'
  | 'PING_FAILED'
  | 'INSECURE_TRANSPORT'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'HTTP'
  | 'INVALID_RESPONSE';

export class AiServiceError extends Error {
  readonly code: AiErrorCode;
  readonly httpStatus?: number;
  constructor(code: AiErrorCode, message: string, httpStatus?: number) {
    super(message);
    this.name = 'AiServiceError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface AiService {
  getProviders(signal?: AbortSignal): Promise<AiProvidersResponse>;
  connect(config: AiConnectConfig, signal?: AbortSignal): Promise<AiStatusResponse>;
  disconnect(signal?: AbortSignal): Promise<AiStatusResponse>;
  getStatus(signal?: AbortSignal): Promise<AiStatusResponse>;
}

export type McpClientId = 'claude-code' | 'gemini-cli' | 'generic';

export interface McpSnippet {
  id: McpClientId;
  label: string;
  hint: string;
  text: string;
}
