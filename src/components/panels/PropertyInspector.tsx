import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useDesignStore } from '../../store/useDesignStore';
import type { DesignChannel, DesignComponent, Point } from '../../types/schema';
import { formatLength } from '../../utils/coordinates';

const fmt = (n: number) => String(Math.round(n * 100) / 100);

function Row(props: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid grid-cols-[64px_1fr] items-center gap-2">
      <span className="text-xs text-ink-2">{props.label}</span>
      {props.children}
    </label>
  );
}

function NumberField(props: { label: string; value: number; min?: number; unit?: string; disabled?: boolean; onCommit: (v: number) => void }) {
  const [text, setText] = useState(fmt(props.value));
  useEffect(() => setText(fmt(props.value)), [props.value]);

  const commit = () => {
    const n = Number(text.replace(',', '.'));
    const valid = Number.isFinite(n) && (props.min === undefined || n >= props.min);
    if (!valid) setText(fmt(props.value));
    else if (n !== props.value) props.onCommit(n);
    else setText(fmt(props.value));
  };

  return (
    <Row label={props.label}>
      <span className="relative block">
        <input
          className="field pr-9 text-right"
          inputMode="decimal"
          value={text}
          disabled={props.disabled}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') {
              setText(fmt(props.value));
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-ink-3">{props.unit ?? 'µm'}</span>
      </span>
    </Row>
  );
}

function TextField(props: { label: string; value: string; disabled?: boolean; onCommit: (v: string) => void }) {
  const [text, setText] = useState(props.value);
  useEffect(() => setText(props.value), [props.value]);
  return (
    <Row label={props.label}>
      <input
        className="field font-sans"
        value={text}
        disabled={props.disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text !== props.value && props.onCommit(text)}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
    </Row>
  );
}

function Derived({ children }: { children: React.ReactNode }) {
  return <p className="-mt-1 pl-[72px] text-right text-xs text-ink-3">{children}</p>;
}

const TYPE_LABEL = { inlet: 'Einlass', outlet: 'Auslass', mixer: 'Mischer' } as const;

function Kind({ name, id }: { name: string; id: string }) {
  return (
    <div className="flex items-baseline justify-between">
      <span className="text-sm font-medium text-ink">{name}</span>
      <code className="font-mono text-xs text-ink-3" title={id}>
        {id.slice(0, 12)}
      </code>
    </div>
  );
}

function ComponentForm({ c, editable }: { c: DesignComponent; editable: boolean }) {
  const update = useDesignStore((s) => s.updateComponent);
  return (
    <div className="space-y-3">
      <Kind name={TYPE_LABEL[c.type]} id={c.id} />
      <TextField label="Name" value={c.label ?? ''} disabled={!editable} onCommit={(label) => update(c.id, { label })} />
      <NumberField label="x" value={c.x} disabled={!editable} onCommit={(x) => update(c.id, { x })} />
      <NumberField label="y" value={c.y} disabled={!editable} onCommit={(y) => update(c.id, { y })} />
      {c.type === 'mixer' ? (
        <>
          <NumberField label="Breite" value={c.width} min={1} disabled={!editable} onCommit={(width) => update(c.id, { width })} />
          <NumberField label="Höhe" value={c.height} min={1} disabled={!editable} onCommit={(height) => update(c.id, { height })} />
        </>
      ) : (
        <>
          <NumberField label="Radius" value={c.radius} min={1} disabled={!editable} onCommit={(radius) => update(c.id, { radius })} />
          <Derived>Ø {formatLength(c.radius * 2)}</Derived>
        </>
      )}
    </div>
  );
}

function ChannelForm({ ch, editable }: { ch: DesignChannel; editable: boolean }) {
  const update = useDesignStore((s) => s.updateChannel);
  const names = useDesignStore(
    useShallow((s) => ({
      source: s.components[ch.sourceId]?.label ?? ch.sourceId,
      target: s.components[ch.targetId]?.label ?? ch.targetId,
    })),
  );
  const setWaypoint = (i: number, patch: Partial<Point>) =>
    update(ch.id, { waypoints: ch.waypoints.map((p, idx) => (idx === i ? { ...p, ...patch } : p)) });

  return (
    <div className="space-y-3">
      <Kind name="Kanal" id={ch.id} />
      <p className="text-sm text-ink-2">
        {names.source} → {names.target}
      </p>
      <NumberField label="Breite" value={ch.width} min={1} disabled={!editable} onCommit={(width) => update(ch.id, { width })} />
      <Derived>{formatLength(ch.width)}</Derived>

      <div className="border-t border-line pt-3">
        <p className="heading mb-2">Wegpunkte ({ch.waypoints.length})</p>
        {ch.waypoints.length === 0 && <p className="text-xs leading-4 text-ink-3">Doppelklick auf den Kanal fügt einen Wegpunkt ein.</p>}
        <div className="space-y-1">
          {ch.waypoints.map((p, i) => (
            <div key={i} className="grid grid-cols-[16px_1fr_1fr_24px] items-center gap-1.5">
              <span className="text-xs text-ink-3">{i + 1}</span>
              <WaypointInput value={p.x} disabled={!editable} label={`Wegpunkt ${i + 1}, x`} onCommit={(x) => setWaypoint(i, { x })} />
              <WaypointInput value={p.y} disabled={!editable} label={`Wegpunkt ${i + 1}, y`} onCommit={(y) => setWaypoint(i, { y })} />
              <button
                className="btn h-6 w-6 px-0 hover:text-bad"
                title="Wegpunkt entfernen"
                aria-label={`Wegpunkt ${i + 1} entfernen`}
                disabled={!editable}
                onClick={() => update(ch.id, { waypoints: ch.waypoints.filter((_, idx) => idx !== i) })}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function WaypointInput(props: { value: number; label: string; disabled?: boolean; onCommit: (v: number) => void }) {
  const [text, setText] = useState(fmt(props.value));
  useEffect(() => setText(fmt(props.value)), [props.value]);
  const commit = () => {
    const n = Number(text.replace(',', '.'));
    if (!Number.isFinite(n)) setText(fmt(props.value));
    else if (n !== props.value) props.onCommit(n);
  };
  return (
    <input
      className="field h-7 px-1.5 text-right"
      value={text}
      aria-label={props.label}
      disabled={props.disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

export function DrcPanel() {
  const violations = useDesignStore((s) => s.violations);
  const rejection = useDesignStore((s) => s.lastRejection);
  const select = useDesignStore((s) => s.select);

  const selectElement = (id: string) => {
    const st = useDesignStore.getState();
    if (st.components[id]) select({ type: 'component', id });
    else if (st.channels[id]) select({ type: 'channel', id });
  };

  return (
    <section className="border-t border-line px-4 py-4">
      <div className="mb-3 flex items-baseline justify-between">
        <h3 className="heading">Entwurfsregeln (DRC)</h3>
        {violations.length > 0 && <span className="text-xs text-ink-3">{violations.length}</span>}
      </div>

      {rejection && (
        <div className="mb-3 border-l-2 border-bad pl-3 text-xs leading-4" role="alert">
          <p className="font-medium text-bad">Änderung abgelehnt und zurückgesetzt</p>
          <p className="mt-0.5 text-ink-2">
            {rejection.label}: {rejection.message}
          </p>
        </div>
      )}

      {violations.length === 0 && !rejection && (
        <p className="flex items-center gap-2 text-xs text-ink-2">
          <span className="h-2 w-2 rounded-full bg-ok" aria-hidden /> Keine Verstöße gemeldet
        </p>
      )}

      <ul className="divide-y divide-line">
        {violations.map((v, i) => (
          <li key={`${v.code}-${i}`} className="flex gap-2 py-2.5 text-xs leading-4 first:pt-0">
            <span
              className={`mt-1 h-2 w-2 shrink-0 rounded-full ${v.severity === 'error' ? 'bg-bad' : 'bg-warn'}`}
              role="img"
              aria-label={v.severity === 'error' ? 'Fehler' : 'Warnung'}
            />
            <div className="min-w-0">
              <p className="font-mono font-bold text-ink">{v.code}</p>
              <p className="mt-0.5 text-ink-2">{v.message}</p>
              {v.value !== undefined && v.limit !== undefined && (
                <p className="mt-0.5 text-ink-3">
                  {formatLength(v.value)} (Grenzwert {formatLength(v.limit)})
                </p>
              )}
              <div className="mt-1.5 flex flex-wrap gap-1">
                {v.elementIds.map((id) => (
                  <button
                    key={id}
                    className="rounded border border-line-strong px-1.5 font-mono text-xs leading-5 text-ink-2 transition-colors hover:bg-sunken hover:text-ink"
                    onClick={() => selectElement(id)}
                  >
                    {id.slice(0, 10)}
                  </button>
                ))}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PropertyInspector() {
  const selection = useDesignStore((s) => s.selection);
  const component = useDesignStore((s) => (s.selection?.type === 'component' ? s.components[s.selection.id] : undefined));
  const channel = useDesignStore((s) => (s.selection?.type === 'channel' ? s.channels[s.selection.id] : undefined));
  const editable = useDesignStore((s) => s.connection === 'open');
  const deleteSelection = useDesignStore((s) => s.deleteSelection);

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <section className="px-4 py-4">
        <div className="mb-3 flex h-6 items-center justify-between">
          <h3 className="heading">Eigenschaften</h3>
          {selection && (
            <button className="btn btn-sm -mr-2 hover:text-bad" disabled={!editable} title="Löschen (Entf)" onClick={() => deleteSelection()}>
              Löschen
            </button>
          )}
        </div>
        {component && <ComponentForm c={component} editable={editable} />}
        {channel && <ChannelForm ch={channel} editable={editable} />}
        {!component && !channel && <p className="text-xs leading-4 text-ink-3">Nichts ausgewählt. Ein Element anklicken, um seine Parameter zu bearbeiten.</p>}
      </section>
      <DrcPanel />
    </div>
  );
}
