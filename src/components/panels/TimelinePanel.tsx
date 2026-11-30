import { useEffect, useRef } from 'react';
import { useDesignStore } from '../../store/useDesignStore';
import type { ActorKind, TimelineEntry } from '../../types/schema';

const ACTOR: Record<ActorKind, { label: string; cls: string }> = {
  human: { label: 'Mensch', cls: 'text-ink-2' },
  ai: { label: 'KI', cls: 'font-semibold text-accent' },
  system: { label: 'System', cls: 'text-ink-3' },
};

const STATUS: Record<TimelineEntry['status'], { label: string; dot: string }> = {
  applied: { label: 'Angewendet', dot: 'bg-ok' },
  pending: { label: 'Ausstehend', dot: 'bg-warn animate-pulse' },
  rejected: { label: 'Abgelehnt', dot: 'bg-bad' },
};

const time = (ts: number) => new Date(ts).toLocaleTimeString('de-DE');

function Row({ e }: { e: TimelineEntry }) {
  const actor = ACTOR[e.actor];
  const status = STATUS[e.status];
  return (
    <li className="grid h-7 grid-cols-[64px_56px_minmax(0,1fr)_40px_16px] items-center gap-3 px-4 text-xs">
      <span className="font-mono text-ink-3">{time(e.timestamp)}</span>
      <span className={actor.cls}>{actor.label}</span>
      <span className={`truncate text-sm ${e.status === 'rejected' ? 'text-ink-3 line-through' : 'text-ink'}`} title={e.label}>
        {e.label}
      </span>
      <span className="text-right font-mono text-ink-3">{e.revision !== undefined ? `r${e.revision}` : ''}</span>
      <span className="flex justify-end" title={status.label}>
        <span className={`h-2 w-2 rounded-full ${status.dot}`} role="img" aria-label={status.label} />
      </span>
    </li>
  );
}

export function TimelinePanel() {
  const timeline = useDesignStore((s) => s.timeline);
  const endRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [timeline.length]);

  const visible = timeline.slice(-300);

  return (
    <section className="flex h-44 shrink-0 flex-col border-t border-line bg-chrome">
      <div className="flex h-8 shrink-0 items-baseline justify-between px-4 pt-2">
        <h3 className="heading">Design-Timeline</h3>
        <span className="text-xs text-ink-3">{timeline.length} Schritte</span>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto pb-1">
        {visible.length === 0 && <li className="px-4 py-2 text-xs text-ink-3">Noch keine Änderungen.</li>}
        {visible.map((e) => (
          <Row key={e.id} e={e} />
        ))}
        <li ref={endRef} />
      </ul>
    </section>
  );
}
