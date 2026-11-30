import { useEffect, useRef, useState } from 'react';
import { Redo2, Undo2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { type ConnectionStatus, type ToolMode, useDesignStore } from '../../store/useDesignStore';
import { type ExportFormat, exportDesign } from '../../services/restClient';
import { AiConnectButton } from '../ai/AiConnectButton';

const TOOLS: Array<{ mode: ToolMode; label: string; hint: string }> = [
  { mode: 'select', label: 'Auswählen', hint: 'V' },
  { mode: 'pan', label: 'Verschieben', hint: 'H · Leertaste · Mitteltaste' },
  { mode: 'add-inlet', label: 'Einlass', hint: 'I' },
  { mode: 'add-outlet', label: 'Auslass', hint: 'O' },
  { mode: 'add-mixer', label: 'Mischer', hint: 'M' },
  { mode: 'draw-channel', label: 'Kanal', hint: 'C · erst Quelle, dann Ziel klicken' },
];

const CONNECTION: Record<ConnectionStatus, { label: string; dot: string }> = {
  open: { label: 'Verbunden', dot: 'bg-ok' },
  connecting: { label: 'Verbinde …', dot: 'bg-warn animate-pulse' },
  reconnecting: { label: 'Wiederverbinden …', dot: 'bg-warn animate-pulse' },
  closed: { label: 'Getrennt', dot: 'bg-bad' },
};

export function ConnectionBadge() {
  const status = useDesignStore((s) => s.connection);
  const { label, dot } = CONNECTION[status];
  return (
    <span className="inline-flex items-center gap-2 px-1 text-sm text-ink-2" title="WebSocket-Status">
      <span className={`h-2 w-2 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

function Divider() {
  return <div className="mx-2 h-5 w-px bg-line-strong" role="separator" />;
}

function ExportMenu() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const run = async (format: ExportFormat) => {
    setOpen(false);
    setBusy(true);
    setError(null);
    try {
      await exportDesign(format);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export fehlgeschlagen');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative" ref={rootRef}>
      <button className="btn btn-outline" onClick={() => setOpen((v) => !v)} disabled={busy} title="Entwurf exportieren" aria-haspopup="menu" aria-expanded={open}>
        {busy ? 'Export …' : 'Export'}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-10 z-20 w-36 overflow-hidden rounded border border-line-strong bg-paper py-1 shadow-[0_4px_16px_rgba(31,33,36,0.10)]">
          {(['svg', 'dxf'] as const).map((f) => (
            <button key={f} role="menuitem" className="block h-8 w-full px-3 text-left text-sm text-ink transition-colors hover:bg-sunken" onClick={() => run(f)}>
              Als {f.toUpperCase()}
            </button>
          ))}
        </div>
      )}
      {error && (
        <div role="alert" className="absolute right-0 top-10 z-30 w-72 rounded border border-bad bg-bad-tint p-3 text-xs text-bad">
          {error}
        </div>
      )}
    </div>
  );
}

function ToolButton(props: { on?: boolean; toggle?: boolean; disabled?: boolean; title: string; label?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      className={`btn ${props.on ? (props.toggle ? 'border-line-strong bg-sunken text-ink' : 'btn-on') : ''}`}
      title={props.title}
      aria-label={props.label}
      aria-pressed={props.on === undefined ? undefined : props.on}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

export function Toolbar(props: { aiDrawerOpen: boolean; onToggleAiDrawer: () => void }) {
  const tool = useDesignStore((s) => s.tool);
  const setTool = useDesignStore((s) => s.setTool);
  const canUndo = useDesignStore((s) => s.past.length > 0 && s.connection === 'open');
  const canRedo = useDesignStore((s) => s.future.length > 0 && s.connection === 'open');
  const snap = useDesignStore((s) => s.snapEnabled);

  return (
    <header className="flex h-12 shrink-0 items-center border-b border-line bg-chrome px-4">
      <span className="mr-4 shrink-0 whitespace-nowrap text-sm font-semibold tracking-tight text-ink max-[1399px]:hidden">Mikrofluidik-CAD</span>

      <ToolButton toggle on={props.aiDrawerOpen} title="KI-Chat ein-/ausblenden" onClick={props.onToggleAiDrawer}>
        KI-Chat
      </ToolButton>
      <Divider />

      <div className="flex items-center gap-0.5" role="toolbar" aria-label="Werkzeuge">
        {TOOLS.map(({ mode, label, hint }) => (
          <ToolButton key={mode} on={tool === mode} title={`${label} (${hint})`} onClick={() => setTool(mode)}>
            {label}
          </ToolButton>
        ))}
      </div>
      <Divider />

      <ToolButton title="Rückgängig (Strg+Z)" label="Rückgängig" disabled={!canUndo} onClick={() => useDesignStore.getState().undo()}>
        <Undo2 size={16} />
      </ToolButton>
      <ToolButton title="Wiederholen (Strg+Shift+Z)" label="Wiederholen" disabled={!canRedo} onClick={() => useDesignStore.getState().redo()}>
        <Redo2 size={16} />
      </ToolButton>
      <Divider />

      <ToolButton title="Zoom zurücksetzen (1 mm = 50 px)" onClick={() => useDesignStore.getState().resetViewport()}>
        100 %
      </ToolButton>
      <ToolButton title="Gesamten Entwurf einpassen" onClick={() => useDesignStore.getState().fitToContent()}>
        Einpassen
      </ToolButton>
      <ToolButton toggle on={snap} title="Am Raster fangen" onClick={() => useDesignStore.getState().toggleSnap()}>
        Raster
      </ToolButton>

      <div className="ml-auto flex items-center gap-1">
        <AiConnectButton />
        <ConnectionBadge />
        <Divider />
        <ExportMenu />
      </div>
    </header>
  );
}
