import { useEffect, useRef, useState } from 'react';
import { Check, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { selectChatReady, useAiConnectionStore } from '../../store/useAiConnectionStore';
import { type AgentRun, useDesignStore } from '../../store/useDesignStore';

export function AiCommandDrawer({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('');
  const [sketch, setSketch] = useState<{ name: string; url: string } | null>(null);
  const prompts = useDesignStore((s) => s.prompts);
  const online = useDesignStore((s) => s.connection === 'open');
  const sendPrompt = useDesignStore((s) => s.sendPrompt);
  const aiReady = useAiConnectionStore(selectChatReady);
  const aiMode = useAiConnectionStore((s) => s.mode);
  const aiConnected = useAiConnectionStore((s) => s.status === 'connected');
  const openAiModal = useAiConnectionStore((s) => s.openModal);
  const agentBusy = prompts.some((p) => p.agent?.status === 'running');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    if (sketch) URL.revokeObjectURL(sketch.url);
  }, [sketch]);

  const submit = () => {
    if (!aiReady || agentBusy) return;
    if (sendPrompt(text)) setText('');
  };

  return (
    <aside className="flex w-80 shrink-0 flex-col border-r border-line bg-chrome">
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-line pl-4 pr-2">
        <h3 className="heading">KI-Chat</h3>
        <button className="btn h-6 w-6 px-0" onClick={onClose} title="Schließen" aria-label="Chat schließen">
          <X size={14} />
        </button>
      </div>

      <ul className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-4" data-testid="ai-chat-list">
        {prompts.length === 0 && (
          <li className="text-sm leading-5 text-ink-2">
            <p>Beschreibe, was gezeichnet werden soll. Zum Beispiel:</p>
            <p className="mt-2 border-l-2 border-line-strong pl-3 text-ink">
              Lege einen Einlass links und einen Auslass rechts an und verbinde sie mit einem 100-µm-Kanal.
            </p>
            <p className="mt-2 hint">Änderungen erscheinen live im Editor und in der Timeline.</p>
          </li>
        )}
        {prompts.map((p) => (
          <li key={p.id} className="space-y-3" data-testid="ai-chat-entry">
            <div>
              <p className="whitespace-pre-wrap text-sm font-medium text-ink">{p.text}</p>
              <p className={`mt-1 text-xs ${p.status === 'failed' ? 'text-bad' : 'text-ink-3'}`}>
                {p.status === 'failed' ? 'Nicht gesendet (offline)' : 'Gesendet'} · {new Date(p.timestamp).toLocaleTimeString('de-DE')}
              </p>
            </div>
            {p.agent && <AgentReply run={p.agent} />}
          </li>
        ))}
      </ul>

      <div className="space-y-3 border-t border-line px-4 py-4">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) setSketch({ name: f.name, url: URL.createObjectURL(f) });
            e.target.value = '';
          }}
        />

        {!aiReady && (
          <p className="text-xs leading-4 text-ink-2" data-testid="ai-drawer-hint">
            {aiConnected && aiMode === 'mcp' ? (
              <>
                MCP-Modus: Anweisungen gibst du im externen Client (z. B. Claude Code). Seine Änderungen erscheinen hier live.{' '}
                <button className="font-medium text-accent underline underline-offset-2 hover:text-accent-strong" onClick={openAiModal}>
                  Auf API-Modus wechseln
                </button>
              </>
            ) : (
              <>
                Keine KI verbunden.{' '}
                <button className="font-medium text-accent underline underline-offset-2 hover:text-accent-strong" onClick={openAiModal}>
                  KI-Anbieter verbinden
                </button>
              </>
            )}
          </p>
        )}

        <textarea
          className="field h-24 resize-none py-2 font-sans leading-5"
          placeholder={aiReady ? 'Anweisung an die KI (Strg+Enter sendet)' : aiConnected ? 'Chat nur im API-Modus' : 'Zuerst einen KI-Anbieter verbinden'}
          disabled={!aiReady}
          data-testid="ai-prompt-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
          }}
        />

        <div className="flex items-center gap-2">
          {sketch ? (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <img src={sketch.url} alt="Skizze" className="h-8 w-8 shrink-0 rounded border border-line object-cover" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs text-ink">{sketch.name}</p>
                <p className="truncate text-xs text-ink-3">Wird noch nicht übertragen</p>
              </div>
              <button className="btn h-6 w-6 px-0" onClick={() => setSketch(null)} title="Skizze entfernen" aria-label="Skizze entfernen">
                <X size={12} />
              </button>
            </div>
          ) : (
            <button className="btn btn-sm -ml-2" onClick={() => fileRef.current?.click()} title="Skizze als Bild anhängen (noch nicht angebunden)">
              Skizze anhängen
            </button>
          )}
          <button
            className="btn btn-primary ml-auto"
            disabled={!aiReady || !online || agentBusy || !text.trim()}
            onClick={submit}
            data-testid="ai-send"
          >
            {agentBusy && <LoaderCircle size={14} className="animate-spin" />}
            {agentBusy ? 'KI arbeitet …' : 'Senden'}
          </button>
        </div>
      </div>
    </aside>
  );
}

function AgentReply({ run }: { run: AgentRun }) {
  return (
    <div className="border-l-2 border-accent pl-3 text-sm text-ink" data-testid="ai-agent-reply" data-status={run.status}>
      <ul className="space-y-2">
        {run.steps.map((st, i) =>
          st.kind === 'text' ? (
            <li key={i} className="whitespace-pre-wrap leading-5">
              {st.text}
            </li>
          ) : (
            <li key={i} className="flex items-start gap-2 text-xs text-ink-2">
              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                {!st.result ? (
                  <LoaderCircle size={12} className="animate-spin text-ink-3" />
                ) : st.result.ok ? (
                  <Check size={12} className="text-ok" />
                ) : (
                  <TriangleAlert size={12} className="text-warn" />
                )}
              </span>
              <span className="min-w-0">
                <span className="font-mono text-ink">{st.name}</span>
                {st.result && <span className={`block break-words leading-4 ${st.result.ok ? '' : 'text-warn'}`}>{st.result.summary}</span>}
              </span>
            </li>
          ),
        )}
      </ul>
      {run.status === 'running' && (
        <p className="mt-2 flex items-center gap-2 text-xs text-ink-3">
          <LoaderCircle size={12} className="animate-spin" /> arbeitet …
        </p>
      )}
      {run.status === 'error' && (
        <p className="mt-2 flex items-start gap-2 text-xs text-bad" role="alert">
          <TriangleAlert size={12} className="mt-0.5 shrink-0" /> {run.message ?? 'Fehler'}
        </p>
      )}
      {run.status === 'done' && run.message && <p className="mt-2 text-xs text-warn">{run.message}</p>}
    </div>
  );
}
