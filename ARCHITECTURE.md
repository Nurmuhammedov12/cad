# Frontend-Architektur: Mikrofluidik-CAD

React 18 · TypeScript · Vite · react-konva · Zustand · Tailwind. Verbindet sich per REST und WebSocket mit dem Spring-Boot/JTS-Backend.

## 1. Ordnerstruktur

```
frontend/
├─ package.json · vite.config.ts · tsconfig.json · tailwind.config.js · .env.example
├─ scripts/mock-backend.mjs          Mock für REST + WebSocket (Entwicklung ohne Spring-Backend)
└─ src/
   ├─ main.tsx · App.tsx             IDE-Layout, startet wsClient, lädt Fixture
   ├─ config.ts                      URLs, Standardmaße (µm), History-Limit
   ├─ types/schema.ts                JSON-Contract v0, DRC-Typen, WebSocket-Nachrichten
   ├─ utils/
   │  ├─ coordinates.ts              µm ↔ px, Zoom-zum-Zeiger, Snapping, Raster, Fit, Formatierung
   │  └─ rafThrottle.ts              ein Aufruf pro Animation-Frame
   ├─ store/
   │  ├─ designOps.ts                REINE Logik: applyOp, invertOp, describeOp (kein React)
   │  ├─ useDesignStore.ts           Zustand-Store: Entwurf, Auswahl, optimistisch, Undo/Redo, DRC-Rollback
   │  └─ usePreviewStore.ts          flüchtiger Drag-/Cursor-Zustand (hochfrequent, nie im Netz)
   ├─ services/
   │  ├─ wsClient.ts                 Reconnecting WebSocket + Nachrichten-Routing in den Store
   │  └─ restClient.ts               GET /api/fixture, GET /api/export/{svg|dxf}
   ├─ hooks/                         useElementSize, useKeyboardShortcuts
   ├─ components/
   │  ├─ canvas/                     CadCanvas (Stage, Pan/Zoom) · GridLayer · GeometryLayer · InteractionLayer
   │  └─ panels/                     Toolbar · PropertyInspector (+DRC) · TimelinePanel · AiCommandDrawer · StatusBar
   └─ __tests__/store-and-coordinates.test.ts
```

Die vier Schichten sind strikt getrennt und kennen sich nur in einer Richtung:
`components → store → (Transport-Senke) ← services`. Der Store importiert weder WebSocket noch Konva. Der WebSocket-Client registriert sich beim Öffnen als Senke (`setTransport`) und ruft die `receive*`-Aktionen des Stores auf.

## 2. Zustandsfluss

```
 Mensch (Maus/Inspector)                       KI (MCP-Client → Backend)
        │                                                  │
        ▼                                                  ▼
 dispatchOp(op) ── optimistisch anwenden ──┐        op_applied (ohne eigene opId)
        │   + History-Eintrag               │                  │
        │   + pending[opId] (mit Inverse)   │                  ▼
        ▼                                   │        receiveRemoteOp → applyOp
 ClientMessage {op, opId, baseRevision} ──► Backend (JTS + DRC)
                                            │
              ┌─────────────────────────────┴───────────────┐
              ▼                                             ▼
   op_applied (opId bekannt)                     DRC_FAILED (opId)
   → receiveAck: pending löschen,                → receiveDrcFailure: Inverse anwenden (Rollback),
     Revision, Polygone, Warnungen                 History korrigieren, Verstöße + Hervorhebung
```

* **Jede** Änderung (GUI oder KI) ist eine `DesignOp` (`add/update/remove_component|channel`, `batch`). Das ist zugleich die Granularität der Design-Timeline.
* **Optimistisch:** Die Änderung ist sofort sichtbar. Das Backend bestätigt (`op_applied` mit eigener `opId`) oder lehnt ab (`DRC_FAILED`). Bei Ablehnung wird die vorab berechnete Inverse angewendet, die Geometrie-Polygone werden wiederhergestellt, der History-Eintrag verschwindet und die betroffenen Elemente werden rot markiert.
* **Remote (KI):** Ein `op_applied` ohne bekannte `opId` wird lokal angewendet und in der Timeline als „KI" geführt. Es wird nie zurückgespiegelt.
* **Undo/Redo** ist lokal pro Nutzer: Der Store merkt sich je eigene Änderung `{forward, inverse}`. Undo sendet die Inverse als normale neue Operation, daher sehen Backend und KI ein konsistentes Protokoll. Nach einer KI-Änderung am selben Wert überschreibt Undo diese bewusst.
* **Offline:** Der Server schickt bei jedem (Re-)Connect einen `snapshot`. Deshalb gibt es keine Offline-Queue; solange die Verbindung fehlt, ist `dispatchOp` gesperrt und die Oberfläche zeigt „Bearbeitung gesperrt".

## 3. Koordinaten: µm ↔ px

* **Weltkoordinaten = µm**, y-Achse nach unten, Ursprung (0,0). So sind sie im JSON-Graphen und im Backend.
* Die Szene wird komplett in µm gezeichnet. Die Konva-`Stage` trägt die Transformation `screen = world · scale + (x, y)` (`scale` = px pro µm, Standard 0,05 → 1 mm = 50 px, Grenzen 0,002 bis 5).
* Formen brauchen daher **keine** Umrechnung: Kanalbreite 100 µm ist direkt `strokeWidth = 100`. Konstante Pixelgrößen (Auswahllinien, Handles, Klickbreite) nutzen `strokeScaleEnabled={false}` oder `px / scale`.
* `utils/coordinates.ts` enthält die Helfer für Zeigereingaben: `screenToWorld`, `zoomAtPoint` (Weltpunkt unter dem Zeiger bleibt fest), `snapValue`, `chooseGridStep` (kleinste Dekade 10ⁿ µm mit mindestens 10 px Abstand → Raster und Snap-Schritt wachsen/schrumpfen mit dem Zoom), `fitViewport`.

## 4. Konva-Performance bei wachsender Kanalzahl

1. **Drei Layer:** Grid (statisch, `listening=false`), Geometrie, Interaktion. Beim Pan/Zoom werden nur die Layer neu gezeichnet; React rendert nichts neu.
2. **Pan/Zoom imperativ:** Mausrad und Pan ändern `stage.position/scale` direkt und rufen `batchDraw()`. Der Store bekommt nur eine per `requestAnimationFrame` gedrosselte Kopie (Zoom-Anzeige, Handle-Größe).
3. **Ein Grid-Shape:** Alle Rasterlinien entstehen in einer `sceneFunc` nur für den sichtbaren Weltausschnitt, ohne Knoten pro Linie.
4. **Ein Knoten pro Element, `React.memo`:** Der Store ist nach ID normalisiert (`Record<id, …>`). Jeder Knoten abonniert nur seinen Eintrag (`s.components[id]`, `s.channels[id]`). Eine Änderung rendert genau die betroffenen Knoten neu, der Layer nur bei Hinzufügen/Löschen (`useShallow` auf die ID-Liste).
5. **Drag ohne Re-Render:** Während des Ziehens bewegt Konva den Knoten selbst. Nur die angebundenen Kanäle folgen über `usePreviewStore` (gedrosselt, pro ID abonniert). Erst bei `dragend` gibt es **eine** `update_component`-Operation (Store + WebSocket + History).
6. **Eigene Hit-Funktion pro Kanal:** Die Klickfläche ist die Mittellinie mit mindestens 12 px Breite, unabhängig von der gezeichneten Breite (dünne Kanäle bleiben treffbar). Die Interaktions-Ebene schaltet beim Pannen `listening` ab.
7. **`perfectDrawEnabled={false}`, `shadowForStrokeEnabled={false}`** auf allen Formen. Ohne Cache auf skalierten Strichen, da Caching beim Zoomen unscharf würde.
8. **Veraltete Polygone:** Lokale Änderungen entfernen sofort die JTS-Polygone der betroffenen Elemente. Bis zur neuen Geometrie wird die Mittellinie mit Breite gezeichnet; das sieht gleich aus und kostet nichts.

Nächster Schritt, falls 1.000+ Kanäle nötig werden: Viewport-Culling in `GeometryLayer` (nur Elemente im sichtbaren Ausschnitt mounten) und `Konva.Layer` als statisches Offscreen-Bild während Pan/Zoom.

## 5. Contract v0: Annahmen für das Backend-Team

Die **Nachrichten-Hüllen sind ein Vorschlag des Frontends** und müssen mit dem Backend abgestimmt werden (alles in `src/types/schema.ts`).

| Richtung | Nachricht | Bedeutung |
| --- | --- | --- |
| S → C | `snapshot` | Pflicht direkt nach Connect: komplettes Dokument (+ optional Timeline, Verstöße, Polygone) |
| C → S | `op {opId, baseRevision, op, label}` | eine Änderung des Menschen |
| S → C | `op_applied {opId?, actor, op, revision, geometry?, violations?}` | angewendet. Mit bekannter `opId` = Bestätigung, sonst Änderung eines anderen (KI) |
| S → C | `DRC_FAILED {opId, violations[], message?}` | abgelehnt, Client rollt zurück |
| S → C | `geometry`, `drc_report` | neue Polygone / Live-DRC ohne Änderung |
| C → S | `prompt {promptId, text}` | Platzhalter für den KI-Drawer |

Weitere Annahmen:
* IDs vergibt der Client (`c_…`, `ch_…`); `x`/`y` einer Komponente ist ihr **Mittelpunkt**; Einheit überall µm; y nach unten.
* Löschen einer Komponente löscht auch ihre Kanäle, auf Server und Client.
* Export: `GET /api/export/svg` und `/api/export/dxf` (Pfad angenommen). Dev-Proxy leitet `/api` an `localhost:8080`; der WebSocket verbindet direkt, das Spring-Handler muss den Origin `http://localhost:5173` erlauben.
* Standardmaße in `src/config.ts` (Port-Radius 1000 µm, Kanalbreite 100 µm) sind Platzhalter, mit den AG abzustimmen.

## 5a. KI-Anbieter-Verbindung (`/api/ai/*`)

Der Browser ruft **nie** einen LLM-Anbieter direkt auf und enthält keine Schlüssel. Er sagt nur dem Backend, welcher Anbieter aktiv ist (API-Modus), oder zeigt, wie sich ein externer MCP-Client verbindet (MCP-Modus).

| Datei | Aufgabe |
| --- | --- |
| `types/ai.ts` | Typen + `AiService`-Interface + `AiServiceError` |
| `services/aiService.ts` | HTTP-Client (`createHttpAiService`), In-Memory-Mock (`createMockAiService`), `isTrustedTransport`, `buildMcpSnippets` |
| `store/useAiConnectionStore.ts` | Zustand: `provider/model/mode/status/lastLatencyMs/error`, `connect/disconnect/checkStatus` (Ticket gegen Races) |
| `components/ai/AiConnectButton.tsx` | Toolbar-Button, Status-Polling (30 s), rendert das Modal |
| `components/ai/AiProviderModal.tsx` | Karten, Modell, Schlüssel (maskiert), MCP-Konfiguration, Ping, Trennen |

Backend-Vertrag (implementiert in `backend-node`: `src/api/aiRoutes.ts`, `src/services/aiSessionService.ts`):

- `GET /api/ai/providers` → `{ providers: [{ id: 'anthropic'|'google'|'openai'|'mcp', label, mode: 'api'|'mcp', models: [{id,label}], defaultModel, serverKeyConfigured }] }`
- `POST /api/ai/connect` `{ provider, mode, model?, apiKey? }` → Status-Objekt (unten). Fehler: 401 → Schlüssel abgelehnt, 502/504 → Test fehlgeschlagen, Body `{ message, code? }`.
- `POST /api/ai/disconnect` → Status-Objekt (`status: 'disconnected'`)
- `GET /api/ai/status` → `{ provider, model, mode, status: 'disconnected'|'connecting'|'connected'|'error', latencyMs, error, mcp?: { endpoint, serverName } }`
- Im MCP-Modus führt `connect` den MCP-Tool-`ping` aus.

Sicherheit: Der Sitzungsschlüssel liegt nur im lokalen State des Modals, wird nach Erfolg geleert und nie in Store, `localStorage` oder URL geschrieben. `aiService.connect` verweigert das Senden eines Schlüssels über `http://` an Nicht-Loopback-Hosts (`INSECURE_TRANSPORT`). Das Backend muss den Schlüssel selbst nur im Speicher halten und darf ihn nicht loggen.

Chat: `AiCommandDrawer` ist nur bei verbundenem **API-Modus** aktiv (`selectChatReady`); im MCP-Modus erklärt ein Hinweis, dass der externe Client die Anweisungen bekommt. Ein Prompt geht als `prompt`-Nachricht raus; `agent_event`-Nachrichten (`started/text/tool_call/tool_result/done/error`) füllen je Prompt einen `AgentRun` im `useDesignStore` (`reduceAgent`). Bricht die WebSocket-Verbindung ab, wird ein laufender Lauf als Fehler beendet.

Mock: `VITE_USE_MOCK_AI=true`. Gemini/OpenAI verlangen einen Schlüssel, Claude nicht; Schlüssel mit `bad…` werden abgelehnt; `window.__aiMock.mcpPingFails = true` simuliert einen fehlgeschlagenen Ping.

## 6. Bekannte Grenzen

* Keine Mehrfachauswahl, kein Touch-Pinch-Zoom, keine Ebenen.
* Backend-Polygone werden für Kanäle gezeichnet; Polygone von Komponenten sind im Schema, werden aber nicht dargestellt.
* Nur gegen den Mock (`scripts/mock-backend.mjs`) in echtem Chrome getestet, noch nicht gegen das Spring-Backend.
* Skizzen-Upload im KI-Drawer ist ein Platzhalter.

## Design-System (UI)

Ein kleines, bewusst enges System statt vieler Einzelfälle. Alle Werte stehen in `tailwind.config.js` (und für das Konva-Canvas gespiegelt in `components/canvas/theme.ts`).

* **Farben:** warme Neutraltöne (`paper`, `chrome`, `sunken`, `line`) + Text in drei Stufen (`ink`, `ink-2`, `ink-3`). **Eine** Akzentfarbe (`accent`, Petrol – dieselbe Farbe wie die Kanäle auf dem Canvas) nur für die primäre Aktion, Links und KI-Einträge. Status (`ok`, `warn`, `bad`) wird ausschließlich für Zustände verwendet.
* **Schrift:** Atkinson Hyperlegible Next (UI) und Atkinson Hyperlegible Mono (Zahlen, IDs, Code), über `@fontsource` gebündelt – funktioniert offline und im Docker-Image. Skala: 12 / 13 / 15 / 18 px.
* **Raster:** 4/8 px. Buttons und Felder 32 px hoch, Radius 4 px (Dialog 6 px), keine Verläufe, keine Glows, Schatten nur bei Menü und Dialog.
* **Struktur:** Bereiche werden durch 1-px-Linien und Hintergrundstufen getrennt, nicht durch Karten. Aktives Werkzeug = invertierte Taste; Schalter (KI-Chat, Raster) = hinterlegt.
* **Interaktion:** 150 ms Farbübergang, kein Scale/Bounce, einheitlicher `:focus-visible`-Ring, `prefers-reduced-motion` wird respektiert.
* **Klassen:** `.btn`, `.btn-outline`, `.btn-primary`, `.btn-on`, `.btn-sm`, `.field`, `.heading`, `.label`, `.hint` (siehe `src/index.css`).
