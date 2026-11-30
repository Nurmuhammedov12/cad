import type Konva from 'konva';
import type { Point } from '../../types/schema';
import { screenToWorld } from '../../utils/coordinates';

export function stageViewport(stage: Konva.Stage) {
  return { x: stage.x(), y: stage.y(), scale: stage.scaleX() };
}

export function getWorldPointer(stage: Konva.Stage): Point | null {
  const pos = stage.getPointerPosition();
  return pos ? screenToWorld(pos, stageViewport(stage)) : null;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}
