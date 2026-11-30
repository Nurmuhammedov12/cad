import { useEffect, useState } from 'react';
import { CadCanvas } from './components/canvas/CadCanvas';
import { AiCommandDrawer } from './components/panels/AiCommandDrawer';
import { PropertyInspector } from './components/panels/PropertyInspector';
import { StatusBar } from './components/panels/StatusBar';
import { TimelinePanel } from './components/panels/TimelinePanel';
import { Toolbar } from './components/panels/Toolbar';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { fetchFixture } from './services/restClient';
import { wsClient } from './services/wsClient';
import { useDesignStore } from './store/useDesignStore';

export default function App() {
  const [aiOpen, setAiOpen] = useState(true);
  useKeyboardShortcuts();

  useEffect(() => {
    wsClient.start();

    const abort = new AbortController();
    fetchFixture(abort.signal)
      .then((doc) => useDesignStore.getState().loadFixture(doc))
      .catch(() => undefined);

    return () => {
      abort.abort();
      wsClient.stop();
    };
  }, []);

  return (
    <div className="flex h-full flex-col">
      <Toolbar aiDrawerOpen={aiOpen} onToggleAiDrawer={() => setAiOpen((v) => !v)} />

      <div className="flex min-h-0 flex-1">
        {aiOpen && <AiCommandDrawer onClose={() => setAiOpen(false)} />}

        <div className="flex min-w-0 flex-1 flex-col">
          <main className="min-h-0 flex-1">
            <CadCanvas />
          </main>
          <TimelinePanel />
        </div>

        <aside className="w-72 shrink-0 border-l border-line bg-chrome">
          <PropertyInspector />
        </aside>
      </div>

      <StatusBar />
    </div>
  );
}
