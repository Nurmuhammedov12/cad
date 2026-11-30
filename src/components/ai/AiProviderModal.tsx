import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Eye, EyeOff, LoaderCircle, X } from 'lucide-react';
import { API_BASE, USE_MOCK_AI } from '../../config';
import { buildMcpSnippets, fallbackMcpInfo, isLoopbackEndpoint, isTrustedTransport } from '../../services/aiService';
import { useAiConnectionStore } from '../../store/useAiConnectionStore';
import { MODEL_ID_RE, type AiProviderInfo, type McpClientId, type ProviderId } from '../../types/ai';
import { STATUS_LABEL, StatusDot } from './aiUi';

const ORDER: ProviderId[] = ['anthropic', 'google', 'openai', 'mcp'];
const CUSTOM = '__custom__';

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    ta.remove();
  }
}

export function AiProviderModal() {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  const storeProvider = useAiConnectionStore((s) => s.provider);
  const storeModel = useAiConnectionStore((s) => s.model);
  const status = useAiConnectionStore((s) => s.status);
  const latency = useAiConnectionStore((s) => s.lastLatencyMs);
  const error = useAiConnectionStore((s) => s.error);
  const mcpFromBackend = useAiConnectionStore((s) => s.mcp);
  const providers = useAiConnectionStore((s) => s.providers);
  const providersLoading = useAiConnectionStore((s) => s.providersLoading);
  const providersError = useAiConnectionStore((s) => s.providersError);
  const closeModal = useAiConnectionStore((s) => s.closeModal);

  const [selected, setSelected] = useState<ProviderId>(storeProvider ?? 'anthropic');
  const [modelChoice, setModelChoice] = useState<Partial<Record<ProviderId, string>>>(
    storeProvider && storeModel ? { [storeProvider]: storeModel } : {},
  );
  const [customModel, setCustomModel] = useState<Partial<Record<ProviderId, string>>>({});
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [mcpClient, setMcpClient] = useState<McpClientId>('claude-code');
  const [copied, setCopied] = useState(false);

  const trusted = useMemo(() => isTrustedTransport(API_BASE, typeof location !== 'undefined' ? location : undefined), []);

  useEffect(() => {
    if (useAiConnectionStore.getState().providers === null) void useAiConnectionStore.getState().loadProviders();
  }, []);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeModal();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const f = dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (f.length === 0) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      const target = previouslyFocused?.isConnected ? previouslyFocused : document.querySelector<HTMLElement>('[data-ai-trigger]');
      target?.focus?.();
    };
  }, [closeModal]);

  const ordered = useMemo(
    () => (providers ? [...providers].sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id)) : []),
    [providers],
  );
  const info: AiProviderInfo | undefined = ordered.find((p) => p.id === selected);
  const chosen = info ? (modelChoice[info.id] ?? info.defaultModel ?? info.models[0]?.id ?? '') : '';
  const isCustom = !!info && (chosen === CUSTOM || (chosen !== '' && !info.models.some((m) => m.id === chosen)));
  const customText = info ? (customModel[info.id] ?? (isCustom && chosen !== CUSTOM ? chosen : '')) : '';
  const model = info ? (isCustom ? customText.trim() : chosen) || undefined : undefined;
  const modelValid = model !== undefined && MODEL_ID_RE.test(model);

  const busy = status === 'connecting';
  const connected = status === 'connected';
  const isActive = storeProvider === selected;
  const sameTarget = connected && isActive && (info?.mode === 'mcp' || storeModel === model);
  const keyRequired = !!info && info.mode === 'api' && !info.serverKeyConfigured && !(connected && isActive);
  const keyMissing = keyRequired && apiKey.trim() === '';
  const keyBlocked = !trusted && apiKey.trim() !== '';
  const shownError = error && (storeProvider === selected || storeProvider === null) ? error : null;

  const mcpInfo = mcpFromBackend ?? fallbackMcpInfo();
  const snippets = useMemo(() => buildMcpSnippets(mcpInfo), [mcpInfo]);
  const snippet = snippets.find((s) => s.id === mcpClient) ?? snippets[0];

  const onConnectApi = useCallback(async () => {
    if (!info) return;
    await useAiConnectionStore.getState().connect({
      provider: info.id,
      mode: 'api',
      model,
      apiKey: apiKey.trim() || undefined,
    });
    if (useAiConnectionStore.getState().status === 'connected') setApiKey('');
  }, [info, model, apiKey]);

  const onPing = useCallback(() => {
    void useAiConnectionStore.getState().connect({ provider: 'mcp', mode: 'mcp' });
  }, []);

  const onCopy = async () => {
    const ok = await copyToClipboard(snippet.text);
    setCopied(ok);
    if (ok) setTimeout(() => setCopied(false), 1800);
  };

  const connectLabel = sameTarget ? 'Erneut testen' : connected ? 'Wechseln & testen' : 'Verbinden & testen';

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/30 p-4 pt-[10vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeModal();
      }}
      data-testid="ai-modal-backdrop"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="w-full max-w-[600px] rounded-md border border-line-strong bg-paper shadow-[0_12px_40px_rgba(31,33,36,0.18)] outline-none"
        data-testid="ai-modal"
      >
        <div className="flex items-center justify-between px-6 pb-4 pt-5">
          <div className="flex items-baseline gap-3">
            <h2 id={titleId} className="text-lg font-semibold tracking-tight text-ink">
              KI-Anbieter verbinden
            </h2>
            {USE_MOCK_AI && (
              <span className="rounded border border-warn px-1.5 text-xs font-medium text-warn" title="VITE_USE_MOCK_AI=true">
                Mock
              </span>
            )}
          </div>
          <button className="btn -mr-2 h-8 w-8 px-0" onClick={closeModal} title="Schließen (Esc)" aria-label="Schließen">
            <X size={16} />
          </button>
        </div>

        <div
          className="flex h-10 items-center gap-2 border-y border-line bg-chrome px-6 text-sm text-ink-2"
          aria-live="polite"
          data-testid="ai-modal-status"
        >
          <StatusDot status={status} />
          <span className="font-medium text-ink">{STATUS_LABEL[status]}</span>
          {connected && storeProvider && (
            <span className="min-w-0 truncate">
              · {ordered.find((p) => p.id === storeProvider)?.label ?? storeProvider}
              {storeModel ? ` · ${storeModel}` : ''}
              {latency !== null ? ` · ${latency} ms` : ''}
            </span>
          )}
          {(connected || storeProvider !== null) && (
            <button
              className="btn btn-sm -mr-2 ml-auto"
              disabled={busy}
              onClick={() => void useAiConnectionStore.getState().disconnect()}
              data-testid="ai-disconnect"
            >
              Trennen
            </button>
          )}
        </div>

        <div className="px-6 py-5">
          {providersLoading && !providers && (
            <p className="flex items-center gap-2 text-sm text-ink-2">
              <LoaderCircle size={14} className="animate-spin" /> Anbieter werden geladen …
            </p>
          )}
          {providersError && !providers && (
            <div role="alert" className="flex items-start gap-3 border-l-2 border-bad pl-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-bad">Anbieterliste konnte nicht geladen werden</p>
                <p className="mt-0.5 break-words text-ink-2">{providersError}</p>
              </div>
              <button className="btn btn-outline btn-sm" onClick={() => void useAiConnectionStore.getState().loadProviders()}>
                Erneut versuchen
              </button>
            </div>
          )}

          {providers && (
            <div role="radiogroup" aria-label="KI-Anbieter" className="-mx-3 divide-y divide-line">
              {ordered.map((p) => {
                const on = p.id === selected;
                const active = storeProvider === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setSelected(p.id)}
                    className={`flex h-12 w-full items-center gap-3 px-3 text-left transition-colors hover:bg-chrome ${on ? 'bg-chrome' : ''}`}
                    data-testid={`ai-card-${p.id}`}
                  >
                    <span
                      aria-hidden
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${on ? 'border-accent' : 'border-line-strong'}`}
                    >
                      {on && <span className="h-2 w-2 rounded-full bg-accent" />}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{p.label}</span>
                    <span className="shrink-0 text-xs text-ink-3" title={p.mode === 'mcp' ? 'MCP-Modus: Client verbindet sich' : 'API-Modus: Backend ruft die KI'}>{p.mode === 'mcp' ? 'MCP' : 'API'}</span>
                    <span className="flex w-2 shrink-0 justify-end">{active && <StatusDot status={status} />}</span>
                  </button>
                );
              })}
            </div>
          )}

          {info?.mode === 'api' && (
            <section className="mt-5 space-y-4 border-t border-line pt-5" aria-label={`${info.label} – API-Modus`}>
              <div>
                <label className="label mb-1.5 block" htmlFor={`${titleId}-model`}>
                  Modell
                </label>
                <select
                  id={`${titleId}-model`}
                  className="field font-sans"
                  value={isCustom ? CUSTOM : chosen}
                  disabled={busy}
                  onChange={(e) => setModelChoice((m) => ({ ...m, [info.id]: e.target.value }))}
                  data-testid="ai-model"
                >
                  {info.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  <option value={CUSTOM}>Eigene Modell-ID …</option>
                </select>
                {isCustom && (
                  <div className="mt-2">
                    <input
                      className="field"
                      value={customText}
                      onChange={(e) => {
                        setCustomModel((m) => ({ ...m, [info.id]: e.target.value }));
                        setModelChoice((m) => ({ ...m, [info.id]: CUSTOM }));
                      }}
                      placeholder="z. B. gemini-3.8-flash"
                      autoComplete="off"
                      spellCheck={false}
                      disabled={busy}
                      aria-label="Eigene Modell-ID"
                      data-testid="ai-model-custom"
                    />
                    {!modelValid && customText.trim() !== '' && <p className="mt-1.5 text-xs text-bad">Erlaubt sind Buchstaben, Ziffern und . _ : -</p>}
                    <p className="hint mt-1.5">Anbieter ersetzen Modelle regelmäßig. Die aktuelle ID steht in deren Dokumentation und wird beim Verbinden geprüft.</p>
                  </div>
                )}
              </div>

              <div>
                <label className="label mb-1.5 block" htmlFor={`${titleId}-key`}>
                  Sitzungs-Schlüssel{info.serverKeyConfigured ? ' (optional)' : ''}
                </label>
                <div className="relative">
                  <input
                    id={`${titleId}-key`}
                    type={showKey ? 'text' : 'password'}
                    className="field pr-9"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={info.serverKeyConfigured ? 'Leer lassen, um den Schlüssel des Servers zu nutzen' : 'API-Schlüssel eingeben'}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    disabled={busy || !trusted}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !busy && !keyMissing && !keyBlocked) void onConnectApi();
                    }}
                    data-testid="ai-key"
                  />
                  <button
                    type="button"
                    className="btn absolute right-0.5 top-0.5 h-7 w-7 px-0"
                    onClick={() => setShowKey((v) => !v)}
                    title={showKey ? 'Schlüssel verbergen' : 'Schlüssel anzeigen'}
                    aria-label={showKey ? 'Schlüssel verbergen' : 'Schlüssel anzeigen'}
                    disabled={!trusted}
                  >
                    {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
                {trusted ? (
                  <p className="hint mt-1.5">Geht nur an das Backend (HTTPS oder localhost), bleibt dort im Arbeitsspeicher und wird nie im Browser gespeichert.</p>
                ) : (
                  <p role="alert" className="mt-1.5 text-xs text-warn">
                    Unsichere Verbindung (http, kein localhost): Die Eingabe des Schlüssels ist gesperrt. Öffne die Anwendung über HTTPS.
                  </p>
                )}
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || keyMissing || keyBlocked || !modelValid}
                  onClick={() => void onConnectApi()}
                  data-testid="ai-connect"
                >
                  {busy && <LoaderCircle size={14} className="animate-spin" />}
                  {busy ? 'Teste Verbindung …' : connectLabel}
                </button>
                {keyMissing && !busy && <span className="text-xs text-ink-3">{info.label} braucht einen Schlüssel.</span>}
              </div>
            </section>
          )}

          {info?.mode === 'mcp' && (
            <section className="mt-5 space-y-4 border-t border-line pt-5" aria-label="MCP-Modus">
              <p className="text-sm leading-5 text-ink-2">
                Ein externer Client (z. B. Claude Code, Gemini CLI) verbindet sich mit dem MCP-Server des Backends und bearbeitet denselben Entwurf wie
                du, live. Im Browser ist kein API-Schlüssel nötig.
              </p>

              <p className="text-xs text-ink-2">
                Endpunkt{' '}
                <code className="ml-1 rounded bg-sunken px-1.5 py-0.5 font-mono text-ink" data-testid="ai-mcp-endpoint">
                  {mcpInfo.endpoint}
                </code>
              </p>
              {!isLoopbackEndpoint(mcpInfo.endpoint) && (
                <p role="alert" className="text-xs text-warn">
                  Der Endpunkt ist nicht lokal. /mcp ist derzeit nicht authentifiziert – nicht öffentlich erreichbar machen.
                </p>
              )}

              <div>
                <div role="tablist" aria-label="MCP-Client" className="flex gap-4 border-b border-line">
                  {snippets.map((s) => (
                    <button
                      key={s.id}
                      role="tab"
                      aria-selected={s.id === snippet.id}
                      className={`-mb-px h-8 border-b-2 text-sm font-medium transition-colors ${
                        s.id === snippet.id ? 'border-ink text-ink' : 'border-transparent text-ink-3 hover:text-ink'
                      }`}
                      onClick={() => setMcpClient(s.id)}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
                <div role="tabpanel" className="mt-3 space-y-2">
                  <p className="hint">{snippet.hint}</p>
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-sunken p-3 font-mono text-xs leading-5 text-ink" data-testid="ai-mcp-snippet">
                    {snippet.text}
                  </pre>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className="btn btn-outline" onClick={() => void onCopy()} data-testid="ai-copy">
                  {copied ? (
                    <>
                      <Check size={14} className="text-ok" /> Kopiert
                    </>
                  ) : (
                    'Konfiguration kopieren'
                  )}
                </button>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={onPing} data-testid="ai-ping">
                  {busy && <LoaderCircle size={14} className="animate-spin" />}
                  {busy ? 'Ping läuft …' : 'Ping testen'}
                </button>
                {connected && isActive && latency !== null && <span className="text-xs text-ok">Ping OK · {latency} ms</span>}
              </div>
              <p className="hint">
                Der Test ruft das MCP-Tool <code className="font-mono">ping</code> des Backends auf.
              </p>
            </section>
          )}

          {shownError && (
            <div role="alert" className="mt-5 border-l-2 border-bad pl-3 text-sm text-bad" data-testid="ai-error">
              <p className="min-w-0 break-words">{shownError}</p>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-line px-6 py-3">
          <p className="hint">
            {USE_MOCK_AI ? 'Mock: Schlüssel, die mit „bad“ beginnen, werden abgelehnt.' : 'Die KI bearbeitet denselben Entwurf wie du. Änderungen erscheinen live.'}
          </p>
          <button className="btn btn-outline shrink-0" onClick={closeModal}>
            Schließen
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
