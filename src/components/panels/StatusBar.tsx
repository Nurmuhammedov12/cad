import { useDesignStore } from '../../store/useDesignStore';
import { usePreviewStore } from '../../store/usePreviewStore';
import { chooseGridStep, formatLength } from '../../utils/coordinates';

export function StatusBar() {
  const cursor = usePreviewStore((s) => s.cursor);
  const scale = useDesignStore((s) => s.viewport.scale);
  const revision = useDesignStore((s) => s.revision);
  const counts = useDesignStore((s) => `${Object.keys(s.components).length} Bauteile · ${Object.keys(s.channels).length} Kanäle`);
  const snap = useDesignStore((s) => s.snapEnabled);
  const pending = useDesignStore((s) => Object.keys(s.pending).length);
  const grid = chooseGridStep(scale).minor;

  return (
    <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-line bg-chrome px-4 font-mono text-xs text-ink-2">
      <span className="w-40">{cursor ? `x ${Math.round(cursor.x)}  y ${Math.round(cursor.y)} µm` : 'x –  y –'}</span>
      <span>Zoom {(scale * 1000).toFixed(0)} px/mm</span>
      <span>{snap ? `Raster ${formatLength(grid)}` : 'Raster aus'}</span>
      <span>{counts}</span>
      <span className="ml-auto">{pending > 0 ? `${pending} ausstehend · ` : ''}Revision {revision < 0 ? '–' : revision}</span>
    </footer>
  );
}
