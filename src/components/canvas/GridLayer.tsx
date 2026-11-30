import { memo } from 'react';
import { Layer, Shape } from 'react-konva';
import type Konva from 'konva';
import { chooseGridStep } from '../../utils/coordinates';
import { theme } from './theme';

function drawGrid(ctx: Konva.Context, shape: Konva.Shape): void {
  const stage = shape.getStage();
  if (!stage) return;
  const scale = shape.getAbsoluteScale().x;
  const inv = shape.getAbsoluteTransform().copy().invert();
  const p0 = inv.point({ x: 0, y: 0 });
  const p1 = inv.point({ x: stage.width(), y: stage.height() });
  const { minor, major } = chooseGridStep(scale);

  const line = (from: number, to: number, step: number, vertical: boolean, color: string, widthPx: number) => {
    ctx.beginPath();
    for (let v = Math.floor(from / step) * step; v <= to; v += step) {
      if (vertical) {
        ctx.moveTo(v, p0.y);
        ctx.lineTo(v, p1.y);
      } else {
        ctx.moveTo(p0.x, v);
        ctx.lineTo(p1.x, v);
      }
    }
    ctx.setAttr('strokeStyle', color);
    ctx.setAttr('lineWidth', widthPx / scale);
    ctx.stroke();
  };

  line(p0.x, p1.x, minor, true, theme.gridMinor, 1);
  line(p0.y, p1.y, minor, false, theme.gridMinor, 1);
  line(p0.x, p1.x, major, true, theme.gridMajor, 1);
  line(p0.y, p1.y, major, false, theme.gridMajor, 1);

  ctx.beginPath();
  ctx.moveTo(0, p0.y);
  ctx.lineTo(0, p1.y);
  ctx.moveTo(p0.x, 0);
  ctx.lineTo(p1.x, 0);
  ctx.setAttr('strokeStyle', theme.axis);
  ctx.setAttr('lineWidth', 1.5 / scale);
  ctx.stroke();
}

export const GridLayer = memo(function GridLayer({ layerRef }: { layerRef: React.RefObject<Konva.Layer> }) {
  return (
    <Layer ref={layerRef} listening={false}>
      <Shape sceneFunc={drawGrid} listening={false} perfectDrawEnabled={false} />
    </Layer>
  );
});
