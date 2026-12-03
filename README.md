# Nature Shield — Citizen Mobile App

Standalone, mobile-ready offline PWA for civilians, extracted and enhanced from `drone-vision/citizen_app`.

Shows nearby assembly points, shelters, hospitals, and health centres with walking routes computed **locally on the phone** (your position never leaves the device).

## Features

- **Mobile-first UI & touch gestures**
  - Draggable bottom sheet with grabber handle (`peek` / `half` / `full` snap states via swipe or tap)
  - Thumb-friendly mobile bottom navigation bar (**Map**, **Assembly**, **Hospitals**)
  - Floating map action buttons (**Find my location** GPS FAB & **Recenter route** FAB)
  - Full safe-area inset support (`viewport-fit=cover`, `100dvh`, `overscroll-behavior-y: none`)
- **Desktop Mobile View mode**
  - Click the phone icon in the header (or open `/app/?view=mobile`) to preview and demo the exact 390×844 mobile experience inside a phone frame on desktop screens
- **Offline-first PWA**
  - Service worker (`sw.js`) caches the entire app shell and MapLibre vector style/fonts
  - Area pack (`pack.json`) is cached on-device (`store.js`) so routing continues working without a network
  - Supports **Add to Home Screen / Install app** (`beforeinstallprompt` + iOS Safari instructions)
- **Multilingual**: English (`en`), Turkish (`tr`), Greek (`el`)
- **Strict security & privacy**: zero inline scripts/styles (strict CSP), zero tracking, no user coordinates ever sent to any server

## Quick Start

Requires Node.js 20+ (no `npm install` needed — zero external dependencies).

```bash
npm start
```

Then open:
- **Mobile View (on desktop)**: `http://127.0.0.1:3000/app/?view=mobile`
- **Responsive / Desktop**: `http://127.0.0.1:3000/app/`
- **On a real phone (same Wi-Fi)**: use the `Phone (LAN)` URL printed in the terminal

### Connecting to a live `drone-vision` backend

By default, the server serves the bundled offline snapshot in `public/` (Antakya – Defne, Hatay). To connect to a live `drone-vision` instance so operator street confirmations, notices, and place reports stream in real time:

```bash
node server.mjs --api http://127.0.0.1:8000
```

### Connecting to the Operator joint dashboard

To overlay road findings, hand-marked fires, and citizen notices from `OPERATOR-JOINT-DASHBOARD` (hub on port `8020`) directly onto the area pack (default mapping `DASHBOARD_AREAS=defne:hatay_quake`):

```bash
node server.mjs --hub http://127.0.0.1:8020
```

If the hub is unreachable, the server falls back to the bundled offline snapshot.

### Voice agent (112 call in the app)

`node server.mjs --with-voice` starts the LiveKit voice worker from the **Voice_Agents** repository
next to this one (`../Voice_Agents`, or `../Voice_Agents_Hackathon`; `VOICE_AGENTS_DIR` overrides).
The LiveKit token endpoint (`/api/voice/token`) reads that repository's `.env` too, so the citizen app,
the voice agent and the field app share one set of keys. The embedded `voice_agents/` copy is used
only when no Voice_Agents checkout is found. Speech uses ElevenLabs when `ELEVENLABS_API_KEY` is set,
otherwise Gemini (see `Voice_Agents/voice/README.md`).

## Tests

```bash
npm test
```

Runs all unit tests in `tests/citizen/` (`i18n`, `route`, `store`, `sw`).
