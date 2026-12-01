
## Start

```bash
npm install
npm run mock:backend -- --ai-demo  
npm run dev                                   
```

## Bedienung

| Aktion | Eingabe |
| --- | --- |
| Pan | Leertaste + Ziehen, Mitteltaste + Ziehen, oder Werkzeug „Verschieben" (H) |
| Zoom | Mausrad (zum Mauszeiger) |
| Werkzeuge | V Auswählen · I Einlass · O Auslass · M Mischer · C Kanal (erst Quelle, optional Leerklicks als Wegpunkte, dann Ziel) |
| Wegpunkt einfügen / entfernen | Doppelklick auf Kanal / Doppelklick auf Wegpunkt |
| Größe ändern | Handle am ausgewählten Bauteil |
| Undo / Redo | Strg+Z / Strg+Shift+Z |
| Löschen / Abbrechen | Entf / Esc |

## KI per MCP (Claude Desktop)

`mcp/server.mjs` ist ein stdio-MCP-Server. Er verbindet sich per WebSocket mit dem Backend (`ws://localhost:8080/ws/design`), deshalb erscheinen Änderungen sofort im CAD und in der Timeline als „KI“.

Tools: `get_design`, `add_component`, `update_component`, `remove_component`, `add_channel`, `update_channel`, `remove_channel`, `apply_changes` (mehrere Änderungen in einem Schritt), `export_svg`, `ping`.

Eintrag in `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
"cad-live": { "command": "/opt/homebrew/bin/node", "args": ["/Users/salman/cad/mcp/server.mjs"] }
```

Optional: `CAD_WS_URL` und `CAD_API_BASE` per `env` setzen.
