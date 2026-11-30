import { useCallback, useEffect, useRef } from 'react';
import Konva from 'konva';
import { Stage } from 'react-konva';
import type { KonvaEventObject } from 'konva/lib/Node';
import { useElementSize } from '../../hooks/useElementSize';
import { useDesignStore } from '../../store/useDesignStore';
import { usePreviewStore } from '../../store/usePreviewStore';
import { zoomAtPoint } from '../../utils/coordinates';
import { rafThrottle } from '../../utils/rafThrottle';
import { GeometryLayer } from './GeometryLayer';
import { GridLayer } from './GridLayer';
import { InteractionLayer } from './InteractionLayer';
import { getWorldPointer, isEditableTarget, stageViewport } from './stageUtils';
import { theme } from './theme';

Konva.dragButtons = [0];

export function CadCanvas() {
  const [containerRef, size] = useElementSize<HTMLDivElement>();
  const stageRef = useRef<Konva.Stage>(null);
  const gridLayerRef = useRef<Konva.Layer>(null);
  const geometryLayerRef = useRef<Konva.Layer>(null);
  const interactionLayerRef = useRef<Konva.Layer>(null);

  const tool = useDesignStore((s) => s.tool);
  const setCanvasSize = useDesignStore((s) => s.setCanvasSize);
  const hasSnapshot = useDesignStore((s) => s.hasSnapshot);

  const spaceHeld = useRef(false);
  const pan = useRef<{ px: number; py: number; sx: number; sy: number; moved: boolean } | null>(null);
  const justPanned = useRef(false);
  const toolRef = useRef(tool);
  toolRef.current = tool;

  const isPanMode = () => spaceHeld.current || toolRef.current === 'pan';

  const refreshInteractivity = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const panning = isPanMode();
    geometryLayerRef.current?.listening(!panning);
    interactionLayerRef.current?.listening(!panning);
    const dragging = pan.current !== null;
    const t = toolRef.current;
    stage.container().style.cursor = dragging
      ? 'grabbing'
      : panning
        ? 'grab'
        : t === 'select'
          ? 'default'
          : 'crosshair';
  }, []);

  useEffect(refreshInteractivity, [tool, refreshInteractivity]);

  const commitViewport = useRef(
    rafThrottle(() => {
      const stage = stageRef.current;
      if (stage) useDesignStore.getState().setViewport(stageViewport(stage));
    }),
  ).current;

  const stageReady = size.width > 0;
  useEffect(() => {
    if (!stageReady) return;
    const apply = (vp: { x: number; y: number; scale: number }) => {
      const stage = stageRef.current;
      if (!stage) return;
      const cur = stageViewport(stage);
      if (cur.x === vp.x && cur.y === vp.y && cur.scale === vp.scale) return;
      stage.position({ x: vp.x, y: vp.y });
      stage.scale({ x: vp.scale, y: vp.scale });
      stage.batchDraw();
    };
    apply(useDesignStore.getState().viewport);
    return useDesignStore.subscribe((s, prev) => {
      if (s.viewport !== prev.viewport) apply(s.viewport);
    });
  }, [stageReady]);

  useEffect(() => {
    if (size.width > 0) setCanvasSize(size);
  }, [size, setCanvasSize]);

  const fitted = useRef(false);
  useEffect(() => {
    if (!fitted.current && hasSnapshot && size.width > 0) {
      fitted.current = true;
      useDesignStore.getState().fitToContent();
    }
  }, [hasSnapshot, size.width]);

  useEffect(() => () => commitViewport.cancel(), [commitViewport]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isEditableTarget(e.target)) return;
      e.preventDefault();
      if (!spaceHeld.current) {
        spaceHeld.current = true;
        refreshInteractivity();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      spaceHeld.current = false;
      refreshInteractivity();
    };
    const blur = () => {
      spaceHeld.current = false;
      refreshInteractivity();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [refreshInteractivity]);

  const onWheel = (e: KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const stage = stageRef.current;
    const pointer = stage?.getPointerPosition();
    if (!stage || !pointer) return;
    const factor = Math.exp(-e.evt.deltaY * 0.0015);
    const next = zoomAtPoint(stageViewport(stage), pointer, factor);
    stage.position({ x: next.x, y: next.y });
    stage.scale({ x: next.scale, y: next.scale });
    stage.batchDraw();
    commitViewport();
  };

  const onMouseDown = (e: KonvaEventObject<MouseEvent>) => {
    const stage = stageRef.current;
    if (!stage) return;
    const middle = e.evt.button === 1;
    if (middle || (e.evt.button === 0 && isPanMode())) {
      e.evt.preventDefault();
      pan.current = { px: e.evt.clientX, py: e.evt.clientY, sx: stage.x(), sy: stage.y(), moved: false };
      refreshInteractivity();
    }
  };

  const updateCursor = useRef(
    rafThrottle((stage: Konva.Stage) => usePreviewStore.getState().setCursor(getWorldPointer(stage))),
  ).current;
  useEffect(() => () => updateCursor.cancel(), [updateCursor]);

  const onMouseMove = (e: KonvaEventObject<MouseEvent>) => {
    const stage = stageRef.current;
    if (!stage) return;
    const p = pan.current;
    if (p) {
      const dx = e.evt.clientX - p.px;
      const dy = e.evt.clientY - p.py;
      if (Math.abs(dx) + Math.abs(dy) > 3) p.moved = true;
      stage.position({ x: p.sx + dx, y: p.sy + dy });
      stage.batchDraw();
      commitViewport();
    }
    updateCursor(stage);
  };

  useEffect(() => {
    const end = () => {
      if (!pan.current) return;
      justPanned.current = pan.current.moved;
      pan.current = null;
      refreshInteractivity();
      commitViewport();
    };
    window.addEventListener('mouseup', end);
    return () => window.removeEventListener('mouseup', end);
  }, [commitViewport, refreshInteractivity]);

  const onClick = (e: KonvaEventObject<MouseEvent>) => {
    const stage = stageRef.current;
    if (!stage || e.target !== stage || e.evt.button !== 0) return;
    if (justPanned.current) {
      justPanned.current = false;
      return;
    }
    if (isPanMode()) return;
    const world = getWorldPointer(stage);
    if (world) useDesignStore.getState().clickCanvas(world);
  };

  const onTap = () => {
    const stage = stageRef.current;
    const world = stage && getWorldPointer(stage);
    if (world) useDesignStore.getState().clickCanvas(world);
  };

  const connection = useDesignStore((s) => s.connection);

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden" style={{ background: theme.background }}>
      {size.width > 0 && (
        <Stage
          ref={stageRef}
          width={size.width}
          height={size.height}
          onWheel={onWheel}
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onClick={onClick}
          onTap={onTap}
          onContextMenu={(e) => e.evt.preventDefault()}
        >
          <GridLayer layerRef={gridLayerRef} />
          <GeometryLayer layerRef={geometryLayerRef} />
          <InteractionLayer layerRef={interactionLayerRef} />
        </Stage>
      )}
      {connection !== 'open' && (
        <div
          role="status"
          className="pointer-events-none absolute left-1/2 top-4 -translate-x-1/2 rounded border border-line-strong bg-paper px-3 py-1.5 text-xs font-medium text-ink"
        >
          <span className={`mr-2 inline-block h-2 w-2 rounded-full align-middle ${connection === 'connecting' ? 'animate-pulse bg-warn' : 'bg-bad'}`} />
          {connection === 'connecting' ? 'Verbinde mit Backend …' : 'Keine Verbindung – Bearbeitung gesperrt'}
        </div>
      )}
    </div>
  );
}
