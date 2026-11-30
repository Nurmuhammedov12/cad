import { memo, useEffect, useMemo } from 'react';
import { Circle, Layer, Line, Rect } from 'react-konva';
import type Konva from 'konva';
import type { KonvaEventObject } from 'konva/lib/Node';
import { DEFAULTS } from '../../config';
import { type ChannelDraft, useDesignStore } from '../../store/useDesignStore';
import { usePreviewStore } from '../../store/usePreviewStore';
import type { DesignComponent, Point } from '../../types/schema';
import { chooseGridStep, snapValue } from '../../utils/coordinates';
import { rafThrottle } from '../../utils/rafThrottle';
import { HANDLE_PX, OUTLINE_PX, theme } from './theme';

function liveSnapStep(node: Konva.Node): number {
  const stage = node.getStage();
  return useDesignStore.getState().snapEnabled && stage ? chooseGridStep(stage.scaleX()).minor : 0;
}

const stopBubble = (e: KonvaEventObject<MouseEvent | TouchEvent>) => {
  e.cancelBubble = true;
};

const ComponentSelection = memo(function ComponentSelection({ id, scale }: { id: string; scale: number }) {
  const c = useDesignStore((s) => s.components[id]);
  const anchor = usePreviewStore((s) => s.anchors[id]);
  const size = usePreviewStore((s) => s.sizes[id]);
  const previewSize = useMemo(
    () => rafThrottle((s: { radius?: number; width?: number; height?: number }) => usePreviewStore.getState().setSize(id, s)),
    [id],
  );
  useEffect(() => () => previewSize.cancel(), [previewSize]);

  if (!c) return null;
  const view = (size ? { ...c, ...size } : c) as DesignComponent;
  const x = anchor?.x ?? c.x;
  const y = anchor?.y ?? c.y;
  const pad = 4 / scale;
  const handleSize = (HANDLE_PX * 2) / scale;

  const hx = view.type === 'mixer' ? x + view.width / 2 : x + view.radius;
  const hy = view.type === 'mixer' ? y + view.height / 2 : y;

  const onHandleMove = (e: KonvaEventObject<DragEvent>) => {
    const node = e.target;
    const step = liveSnapStep(node);
    const minSize = step || 1;
    if (view.type === 'mixer') {
      const hw = Math.max(minSize, snapValue(Math.abs(node.x() - x), step));
      const hh = Math.max(minSize, snapValue(Math.abs(node.y() - y), step));
      node.position({ x: x + hw, y: y + hh });
      previewSize({ width: hw * 2, height: hh * 2 });
    } else {
      const r = Math.max(minSize, snapValue(Math.abs(node.x() - x), step));
      node.position({ x: x + r, y });
      previewSize({ radius: r });
    }
  };

  const onHandleEnd = () => {
    previewSize.flush();
    const sized = usePreviewStore.getState().sizes[id];
    if (sized) useDesignStore.getState().updateComponent(id, sized);
    usePreviewStore.getState().clearSize(id);
  };

  return (
    <>
      {view.type === 'mixer' ? (
        <Rect
          x={x - view.width / 2 - pad}
          y={y - view.height / 2 - pad}
          width={view.width + 2 * pad}
          height={view.height + 2 * pad}
          stroke={theme.selection}
          strokeWidth={OUTLINE_PX}
          strokeScaleEnabled={false}
          dash={[5, 4]}
          listening={false}
        />
      ) : (
        <Circle
          x={x}
          y={y}
          radius={view.radius + pad}
          stroke={theme.selection}
          strokeWidth={OUTLINE_PX}
          strokeScaleEnabled={false}
          dash={[5, 4]}
          listening={false}
        />
      )}
      <Rect
        x={hx}
        y={hy}
        width={handleSize}
        height={handleSize}
        offsetX={handleSize / 2}
        offsetY={handleSize / 2}
        fill={theme.handleFill}
        stroke={theme.selection}
        strokeWidth={1.5}
        strokeScaleEnabled={false}
        draggable
        onMouseDown={stopBubble}
        onDragMove={onHandleMove}
        onDragEnd={onHandleEnd}
        onMouseEnter={(e) => (e.target.getStage()!.container().style.cursor = 'nwse-resize')}
        onMouseLeave={(e) => (e.target.getStage()!.container().style.cursor = '')}
      />
    </>
  );
});

const ChannelSelection = memo(function ChannelSelection({ id, scale }: { id: string; scale: number }) {
  const ch = useDesignStore((s) => s.channels[id]);
  const src = useDesignStore((s) => (ch ? s.components[ch.sourceId] : undefined));
  const tgt = useDesignStore((s) => (ch ? s.components[ch.targetId] : undefined));
  const srcAnchor = usePreviewStore((s) => (ch ? s.anchors[ch.sourceId] : undefined));
  const tgtAnchor = usePreviewStore((s) => (ch ? s.anchors[ch.targetId] : undefined));
  const preview = usePreviewStore((s) => s.waypoints[id]);
  const previewWaypoints = useMemo(
    () => rafThrottle((pts: Point[]) => usePreviewStore.getState().setWaypoints(id, pts)),
    [id],
  );
  useEffect(() => () => previewWaypoints.cancel(), [previewWaypoints]);

  if (!ch || !src || !tgt) return null;
  const waypoints = preview ?? ch.waypoints;
  const a = srcAnchor ?? src;
  const b = tgtAnchor ?? tgt;
  const flat = [a.x, a.y, ...waypoints.flatMap((p) => [p.x, p.y]), b.x, b.y];
  const r = HANDLE_PX / scale;

  const move = (index: number) => (e: KonvaEventObject<DragEvent>) => {
    const node = e.target;
    const step = liveSnapStep(node);
    const p = { x: snapValue(node.x(), step), y: snapValue(node.y(), step) };
    node.position(p);
    const next = [...(usePreviewStore.getState().waypoints[id] ?? ch.waypoints)];
    next[index] = p;
    previewWaypoints(next);
  };

  const end = () => {
    previewWaypoints.flush();
    const next = usePreviewStore.getState().waypoints[id];
    if (next) useDesignStore.getState().updateChannel(id, { waypoints: next });
    usePreviewStore.getState().clearWaypoints(id);
  };

  const remove = (index: number) => (e: KonvaEventObject<MouseEvent>) => {
    e.cancelBubble = true;
    useDesignStore.getState().updateChannel(id, { waypoints: ch.waypoints.filter((_, i) => i !== index) });
  };

  return (
    <>
      <Line
        points={flat}
        stroke={theme.selection}
        strokeWidth={OUTLINE_PX}
        strokeScaleEnabled={false}
        dash={[6, 4]}
        lineJoin="round"
        listening={false}
      />
      {waypoints.map((p, i) => (
        <Circle
          key={i}
          x={p.x}
          y={p.y}
          radius={r}
          fill={theme.handleFill}
          stroke={theme.selection}
          strokeWidth={1.5}
          strokeScaleEnabled={false}
          draggable
          onMouseDown={stopBubble}
          onDragMove={move(i)}
          onDragEnd={end}
          onDblClick={remove(i)}
        />
      ))}
    </>
  );
});

const DraftChannel = memo(function DraftChannel({ draft, scale }: { draft: ChannelDraft; scale: number }) {
  const source = useDesignStore((s) => s.components[draft.sourceId]);
  const cursor = usePreviewStore((s) => s.cursor);
  if (!source) return null;
  const pts = [source.x, source.y, ...draft.waypoints.flatMap((p) => [p.x, p.y])];
  if (cursor) pts.push(cursor.x, cursor.y);
  return (
    <>
      <Line
        points={pts}
        stroke={theme.draft}
        strokeWidth={DEFAULTS.channelWidthUm}
        opacity={0.35}
        lineCap="round"
        lineJoin="round"
        listening={false}
      />
      <Line
        points={pts}
        stroke={theme.draft}
        strokeWidth={OUTLINE_PX}
        strokeScaleEnabled={false}
        dash={[6, 4]}
        listening={false}
      />
      {draft.waypoints.map((p, i) => (
        <Circle key={i} x={p.x} y={p.y} radius={HANDLE_PX / scale} fill={theme.draft} listening={false} />
      ))}
    </>
  );
});

const ViolationMarkers = memo(function ViolationMarkers({ scale }: { scale: number }) {
  const violations = useDesignStore((s) => s.violations);
  const r = 9 / scale;
  return (
    <>
      {violations.map((v, i) =>
        v.location ? (
          <Circle
            key={`${v.code}-${i}`}
            x={v.location.x}
            y={v.location.y}
            radius={r}
            stroke={v.severity === 'error' ? theme.error : theme.warning}
            strokeWidth={2}
            strokeScaleEnabled={false}
            listening={false}
          />
        ) : null,
      )}
    </>
  );
});

export const InteractionLayer = memo(function InteractionLayer({ layerRef }: { layerRef: React.RefObject<Konva.Layer> }) {
  const selection = useDesignStore((s) => s.selection);
  const draft = useDesignStore((s) => s.channelDraft);
  const scale = useDesignStore((s) => s.viewport.scale);
  return (
    <Layer ref={layerRef}>
      {selection?.type === 'component' && <ComponentSelection key={selection.id} id={selection.id} scale={scale} />}
      {selection?.type === 'channel' && <ChannelSelection key={selection.id} id={selection.id} scale={scale} />}
      {draft && <DraftChannel draft={draft} scale={scale} />}
      <ViolationMarkers scale={scale} />
    </Layer>
  );
});
