import { useEffect } from 'react';
import { isEditableTarget } from '../components/canvas/stageUtils';
import { useDesignStore } from '../store/useDesignStore';
import type { ToolMode } from '../store/useDesignStore';

const TOOL_KEYS: Record<string, ToolMode> = {
  v: 'select',
  h: 'pan',
  i: 'add-inlet',
  o: 'add-outlet',
  m: 'add-mixer',
  c: 'draw-channel',
};

export function useKeyboardShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      const s = useDesignStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
      } else if (mod && key === 'y') {
        e.preventDefault();
        s.redo();
      } else if (!mod && (e.key === 'Delete' || e.key === 'Backspace')) {
        if (s.selection) {
          e.preventDefault();
          s.deleteSelection();
        }
      } else if (e.key === 'Escape') {
        s.cancelInteraction();
      } else if (!mod && !e.altKey && TOOL_KEYS[key]) {
        s.setTool(TOOL_KEYS[key]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
