import { useEffect } from 'react';
import { useAiConnectionStore } from '../../store/useAiConnectionStore';
import { AiProviderModal } from './AiProviderModal';
import { PROVIDER_LABEL, STATUS_LABEL, StatusDot } from './aiUi';

const POLL_MS = 30_000;

export function AiConnectButton() {
  const provider = useAiConnectionStore((s) => s.provider);
  const model = useAiConnectionStore((s) => s.model);
  const mode = useAiConnectionStore((s) => s.mode);
  const status = useAiConnectionStore((s) => s.status);
  const latency = useAiConnectionStore((s) => s.lastLatencyMs);
  const error = useAiConnectionStore((s) => s.error);
  const modalOpen = useAiConnectionStore((s) => s.modalOpen);
  const openModal = useAiConnectionStore((s) => s.openModal);

  useEffect(() => {
    void useAiConnectionStore.getState().checkStatus();
  }, []);

  const polling = provider !== null;
  useEffect(() => {
    if (!polling) return;
    const id = setInterval(() => void useAiConnectionStore.getState().checkStatus(), POLL_MS);
    return () => clearInterval(id);
  }, [polling]);

  const name = provider ? PROVIDER_LABEL[provider] : 'Nicht verbunden';
  const title = [
    provider ? `${name}${model ? ` · ${model}` : ''} (${mode === 'mcp' ? 'MCP-Modus' : 'API-Modus'})` : 'Kein KI-Anbieter verbunden',
    STATUS_LABEL[status] + (status === 'connected' && latency !== null ? ` · ${latency} ms` : ''),
    status === 'error' && error ? error : null,
  ]
    .filter(Boolean)
    .join('\n');

  return (
    <>
      <button
        type="button"
        className={`btn ${modalOpen ? 'bg-sunken text-ink' : ''}`}
        onClick={openModal}
        title={title}
        aria-haspopup="dialog"
        aria-expanded={modalOpen}
        aria-label={`KI-Anbieter: ${name}, ${STATUS_LABEL[status]}`}
        data-testid="ai-connect-button"
        data-ai-trigger=""
        data-status={status}
      >
        <StatusDot status={status} />
        <span className={provider ? 'text-ink' : ''}>{name}</span>
      </button>
      {modalOpen && <AiProviderModal />}
    </>
  );
}
