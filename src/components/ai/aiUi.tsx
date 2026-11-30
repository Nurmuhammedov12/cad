import type { AiConnectionStatus, ProviderId } from '../../types/ai';

export const PROVIDER_LABEL: Record<ProviderId, string> = {
  anthropic: 'Claude',
  google: 'Gemini',
  openai: 'OpenAI',
  mcp: 'MCP-Client',
};

export const STATUS_LABEL: Record<AiConnectionStatus, string> = {
  connected: 'Verbunden',
  connecting: 'Verbinde …',
  error: 'Fehler',
  disconnected: 'Nicht verbunden',
};

export const STATUS_DOT: Record<AiConnectionStatus, string> = {
  connected: 'bg-ok',
  connecting: 'bg-warn animate-pulse',
  error: 'bg-bad',
  disconnected: 'bg-line-strong',
};

export function StatusDot({ status, className = '' }: { status: AiConnectionStatus; className?: string }) {
  return <span aria-hidden className={`inline-block h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[status]} ${className}`} />;
}
