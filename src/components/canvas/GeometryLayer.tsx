import { memo, useEffect, useMemo } from 'react';
import { Circle, Group, Layer, Line, Rect, Shape } from 'react-konva';
import type Konva from 'konva';
import type { KonvaEventObject } from 'konva/lib/Node';
import { useShallow } from 'zustand/react/shallow';
import { useDesignStore } from '../../store/useDesignStore';
import { usePreviewStore } from '../../store/usePreviewStore';
import type { DesignComponent, Point } from '../../types/schema';
import { chooseGridStep, insertionIndexForWaypoint, snapValue } from '../../utils/coordinates';
import { rafThrottle } from '../../utils/rafThrottle';
import { MIN_HIT_PX, theme } from './theme';

const isLeftButton = (e: KonvaEventObject<MouseEvent | TouchEvent>) => !('button' in e.evt) || e.evt.button === 0;

const ComponentNode = memo(function ComponentNode({ id }: { id: string }) {
  const c = useDesignStore((s) => s.components[id]);
  const size = usePreviewStore((s) => s.sizes[id]);
  const draggable = useDesignStore((s) => s.tool === 'select');
  const severity = useDesignStore((s) => s.violationSeverity[id]);

  const previewAnchor = useMemo(
    () => rafThrottle((p: Point) => usePreviewStore.getState().setAnchor(id, p)),
    [id],
  );
  useEffect(() => () => previewAnchor.cancel(), [previewAnchor]);

  if (!c) return null;

  const view: DesignComponent = size ? ({ ...c, ...size } as DesignComponent) : c;
  const colors = theme[view.type];
  const stroke = severity === 'error' ? theme.error : severity === 'warning' ? theme.warning : colors.stroke;
  const strokeWidth = severity ? 2.5 : 1.5;

  const onDragMove = (e: KonvaEventObject<DragEvent>) => {
    const node = e.target;
    const stage = node.getStage();
    const st = useDesignStore.getState();
    const step = st.snapEnabled && stage ? chooseGridStep(stage.scaleX()).minor : 0;
    node.position({ x: snapValue(node.x(), step), y: snapValue(node.y(), step) });
    previewAnchor({ x: node.x(), y: node.y() });
  };

  const onDragEnd = (e: KonvaEventObject<DragEvent>) => {
    const node = e.target;
    previewAnchor.cancel();
    const pos = { x: node.x(), y: node.y() };
    const current = useDesignStore.getState().components[id];
    if (current && (current.x !== pos.x || current.y !== pos.y)) {
      if (!useDesignStore.getState().updateComponent(id, pos)) node.position({ x: current.x, y: current.y });
    }
    usePreviewStore.getState().clearAnchor(id);
  };

  const press = (e: KonvaEventObject<MouseEvent | TouchEvent>) => {
    if (isLeftButton(e)) useDesignStore.getState().clickComponent(id);
  };

  return (
    <Group
      x={c.x}
      y={c.y}
      draggable={draggable}
      onMouseDown={press}
      onTap={press}
      onDragMove={onDragMove}
      onDragEnd={onDragEnd}
    >
      {view.type === 'mixer' ? (
        <MixerShape width={view.width} height={view.height} fill={colors.fill} stroke={stroke} strokeWidth={strokeWidth} />
      ) : (
        <>
          <Circle
            radius={view.radius}
            fill={colors.fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeScaleEnabled={false}
            perfectDrawEnabled={false}
          />
          <Circle
            radius={view.radius * 0.45}
            stroke={stroke}
            strokeWidth={1}
            strokeScaleEnabled={false}
            opacity={0.7}
            listening={false}
            perfectDrawEnabled={false}
          />
        </>
      )}
    </Group>
  );
});

function MixerShape(props: { width: number; height: number; fill: string; stroke: string; strokeWidth: number }) {
  const { width, height } = props;
  const zigzag = useMemo(() => {
    const pts: number[] = [];
    const n = 8;
    for (let i = 0; i <= n; i++) {
      pts.push(-width / 2 + (width * i) / n, (i % 2 === 0 ? -1 : 1) * height * 0.25);
    }
    return pts;
  }, [width, height]);
  return (
    <>
      <Rect
        x={-width / 2}
        y={-height / 2}
        width={width}
        height={height}
        cornerRadius={Math.min(width, height) * 0.08}
        fill={props.fill}
        stroke={props.stroke}
        strokeWidth={props.strokeWidth}
        strokeScaleEnabled={false}
        perfectDrawEnabled={false}
      />
      <Line
        points={zigzag}
        stroke={props.stroke}
        strokeWidth={1.25}
        strokeScaleEnabled={false}
        lineJoin="round"
        opacity={0.8}
        listening={false}
        perfectDrawEnabled={false}
      />
    </>
  );
}

const ChannelNode = memo(function ChannelNode({ id }: { id: string }) {
  const ch = useDesignStore((s) => s.channels[id]);
  const src = useDesignStore((s) => (ch ? s.components[ch.sourceId] : undefined));
  const tgt = useDesignStore((s) => (ch ? s.components[ch.targetId] : undefined));
  const rings = useDesignStore((s) => s.geometry[id]);
  const severity = useDesignStore((s) => s.violationSeverity[id]);
  const srcAnchor = usePreviewStore((s) => (ch ? s.anchors[ch.sourceId] : undefined));
  const tgtAnchor = usePreviewStore((s) => (ch ? s.anchors[ch.targetId] : undefined));
  const previewWaypoints = usePreviewStore((s) => s.waypoints[id]);

  const points = useMemo(() => {
    if (!ch || !src || !tgt) return [];
    const a = srcAnchor ?? src;
    const b = tgtAnchor ?? tgt;
    return [a, ...(previewWaypoints ?? ch.waypoints), b].map((p) => ({ x: p.x, y: p.y }));
  }, [ch, src, tgt, srcAnchor, tgtAnchor, previewWaypoints]);

  if (!ch || points.length < 2) return null;

  const previewing = !!(srcAnchor || tgtAnchor || previewWaypoints);
  const usePolygon = !!rings && !previewing;
  const bodyColor = severity === 'error' ? theme.error : severity === 'warning' ? theme.warning : theme.channel;
  const width = ch.width;

  const tracePolyline = (ctx: Konva.Context) => {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  };

  const hitFunc = (ctx: Konva.Context, shape: Konva.Shape) => {
    tracePolyline(ctx);
    ctx.setAttr('lineJoin', 'round');
    ctx.setAttr('lineCap', 'round');
    ctx.setAttr('lineWidth', Math.max(width, MIN_HIT_PX / shape.getAbsoluteScale().x));
    ctx.setAttr('strokeStyle', shape.colorKey);
    ctx.stroke();
  };

  const sceneFunc = (ctx: Konva.Context, shape: Konva.Shape) => {
    if (usePolygon && rings) {
      ctx.beginPath();
      for (const ring of rings) {
        ring.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
        ctx.closePath();
      }
      ctx.fillStrokeShape(shape);
    } else {
      tracePolyline(ctx);
      ctx.strokeShape(shape);
    }
  };

  const press = (e: KonvaEventObject<MouseEvent | TouchEvent>) => {
    if (isLeftButton(e)) useDesignStore.getState().clickChannel(id);
  };

  const onDblClick = (e: KonvaEventObject<MouseEvent>) => {
    if (useDesignStore.getState().tool !== 'select') return;
    const stage = e.target.getStage();
    const pos = stage?.getPointerPosition();
    if (!stage || !pos) return;
    const world = { x: (pos.x - stage.x()) / stage.scaleX(), y: (pos.y - stage.y()) / stage.scaleX() };
    const st = useDesignStore.getState();
    const step = st.snapEnabled ? chooseGridStep(stage.scaleX()).minor : 0;
    const p = { x: snapValue(world.x, step), y: snapValue(world.y, step) };
    const index = insertionIndexForWaypoint(points, world);
    const next = [...ch.waypoints];
    next.splice(index, 0, p);
    st.updateChannel(id, { waypoints: next });
  };

  return (
    <Shape
      sceneFunc={sceneFunc}
      hitFunc={hitFunc}
      fill={usePolygon ? bodyColor : undefined}
      fillRule="evenodd"
      stroke={usePolygon ? theme.channelStroke : bodyColor}
      strokeWidth={usePolygon ? 1 : width}
      strokeScaleEnabled={!usePolygon}
      lineCap="round"
      lineJoin="round"
      opacity={0.92}
      hitStrokeWidth={0}
      perfectDrawEnabled={false}
      shadowForStrokeEnabled={false}
      onMouseDown={press}
      onTap={press}
      onDblClick={onDblClick}
    />
  );
});

export const GeometryLayer = memo(function GeometryLayer({ layerRef }: { layerRef: React.RefObject<Konva.Layer> }) {
  const channelIds = useDesignStore(useShallow((s) => Object.keys(s.channels)));
  const componentIds = useDesignStore(useShallow((s) => Object.keys(s.components)));
  return (
    <Layer ref={layerRef}>
      <Group>
        {channelIds.map((id) => (
          <ChannelNode key={id} id={id} />
        ))}
      </Group>
      <Group>
        {componentIds.map((id) => (
          <ComponentNode key={id} id={id} />
        ))}
      </Group>
    </Layer>
  );
});
