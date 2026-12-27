<div align="center">

<img src="icon-512.png" width="96" height="96" alt="Hermes Cockpit Logo" />

# Hermes Cockpit

**A clean smoked-glass, mobile-first PWA command center for [Nous Research Hermes Agent](https://github.com/NousResearch/hermes-agent).**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform: Web / PWA](https://img.shields.io/badge/Platform-Web%20%7C%20PWA%20%7C%20Android%20%7C%20iOS-2563eb.svg)](#manual-installation-nodejs)
[![Runtime: Node.js 22.13+](https://img.shields.io/badge/Node.js-22.13+-green.svg)](https://nodejs.org/)
[![Docker: Ready](https://img.shields.io/badge/Docker-Ready-2496ed.svg)](#quick-start-with-docker)

</div>

---

## What is Hermes Cockpit?

**Hermes Cockpit** is an open-source, mobile-first web client and control center for running and conversing with **Hermes Agent** from your phone, tablet, or desktop.

While Hermes Agent provides CLI and desktop dashboard interfaces, **Hermes Cockpit** gives you a focused, fullscreen Progressive Web App (PWA) with real-time WebSocket token streaming, collapsible reasoning cards, profile isolation, multi-provider quota telemetry, and a calm smoked-glass interface.

```text
 ┌────────────────────────────────────────────────────────┐
 │  HERMES COCKPIT                              [◉]  [◐]  │  ← header synced to status bar
 ├────────────────────────────────────────────────────────┤
 │  ┌──────────────────────────────────────────────────┐  │
 │  │ [≡]  Active session title          [🔍]    [+]   │  │  ← floating glass capsule
 │  └──────────────────────────────────────────────────┘  │
 │                                                        │
 │  [User] Debug the WebSocket reconnect logic            │
 │                                                        │
 │  [Hermes Agent]                                        │
 │  ┌──────────────────────────────────────────────────┐  │
 │  │ • Thought process · 4 steps                    ⌄ │  │
 │  └──────────────────────────────────────────────────┘  │
 │  Analyzing the backoff loop and session state...       │
 │                                                        │
 │  ┌──────────────────────────────────────────────────┐  │
 │  │ [Model · Effort ⌄]                    32k / 1M   │  │
 │  │ [📎]  Message Hermes...              [🎤]  [➤]   │  │  ← single glass composer dock
 │  └──────────────────────────────────────────────────┘  │
 └────────────────────────────────────────────────────────┘
```

> On **mobile** (`< 960px`), **Chat, Log, Pulse, and Settings** live in the sticky bottom navigation of the slide-out side drawer (`≡`), keeping the chat view distraction-free.  
> On **desktop** (`>= 960px`), a collapsible left sidebar (`Ctrl+B` / `Cmd+B`) houses navigation, profile switching, search (`Ctrl+K` / `Cmd+K`), and session history.

---

## Features

- **Clean Smoked-Glass Design & 8 Theme Presets**: Calm obsidian/graphite dark mode and soft neutral light mode with WCAG AA contrast across all 16 combinations: *Hermes*, *Lime*, *Blush*, *Lagoon*, *Neon*, *Ember*, *Horizon*, and *Ultraviolet*.
- **Fullscreen PWA Experience**: Installs as **Hermes Cockpit** (`display: "fullscreen"`) on Android and iOS with dynamic `theme-color` sync matched to the header/navbar, cutout-safe header & drawer alignment, and resume-safe status bar handling.
- **Custom Original Brand Suite**: Original high-contrast monochrome ink **Pilot Headset + Dark Manga Shades** mascot inspired by Nous Girl on a seamless frosted slate-cobalt glass plate (`icon-512`, `icon-192`, `icon-maskable-*`, `apple-touch-icon`, multi-size `favicon.ico`, and `web/logo.svg`).
- **Streamlined Mobile Drawer Navigation**: Clean chat-first mobile viewport with **Chat**, **Log**, **Pulse**, and **Settings** tucked neatly inside the side drawer (accessible from `≡` on every top-level screen).
- **Smooth GPU-Composited Motion**: Unified enter/exit modal, bottom sheet, and drawer transitions (`SmoothModal`) with global `Escape` stack and swipe-lock, sliding pill indicators (`SlidingThumb`) on **Reasoning effort** and segmented controls, smooth toggle switches, and GPU streaming bubble entrances. Respects `prefers-reduced-motion`.
- **Real-Time WebSocket Streaming & Reasoning**: Instant token streaming, optimistic reconnects, FIFO queued prompt controls (`Send now` / `Cancel`), and collapsible thought process accordions.
- **Dedicated Profile Isolation & Ops**: Auto-scopes mobile sessions to a dedicated Hermes profile (e.g. `hermes-cockpit`), plus built-in screens for **Logs**, **Pulse**, **Skills**, **MCP**, **Cron**, and **Artifacts**.
- **Turn-Based Windowing & State Engine**: Dedicated `src/turnState.ts` state machine (covered by unit tests) preventing stale leases, out-of-order terminal events, and tool-log crowding.
- **Hardened Zero-Dependency Proxy (`server.mjs`)**: Serves pre-compressed static assets (Brotli/Gzip), proxies REST & WebSocket (`/api/ws`), auto-scopes profiles, provides optional 9Router quota telemetry, and enforces security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`), strict `DIST_DIR` path checks, malformed-URI/null-byte `400` guards, auth-gated rate-limited `/__crash` with log rotation, and bounded TTS cache pruning.
- **Audio Cues & Multi-Modal Attachments**: Optional voice alerts for thinking/streaming/ready plus quick file and image attachments.

---

## Screenshots

> *Note: The screenshots below are from an earlier flat-UI revision (prior to the smoked-glass redesign, drawer navigation, and updated logo).*

<div align="center">

| Chat (Dark) | Chat (Light) |
| :---: | :---: |
| <img src="docs/screenshots/chat-dark.png" width="320" alt="Hermes Cockpit Chat Interface - Dark Mode" /> | <img src="docs/screenshots/chat-light.png" width="320" alt="Hermes Cockpit Chat Interface - Light Mode" /> |

| Settings (Dark) | Settings (Light) |
| :---: | :---: |
| <img src="docs/screenshots/settings-dark.png" width="320" alt="Hermes Cockpit Settings - Dark Mode" /> | <img src="docs/screenshots/settings-light.png" width="320" alt="Hermes Cockpit Settings - Light Mode" /> |

</div>

---

## Architecture

```text
 [ Smartphone / Tablet / Desktop ]  (PWA / Browser)
                 │
                 ▼  (HTTPS via Tailscale / Local Network / Reverse Proxy)
 ┌──────────────────────────────────────────────────────────────┐
 │  HERMES COCKPIT SERVER (Port 8088)                           │
 │  • node server.mjs (Zero external production dependencies)   │
 │  • Serves pre-compressed PWA static assets (Brotli / Gzip)   │
 │  • Proxies REST API & upgrades WebSocket (/api/ws)           │
 │  • Auto-injects target profile (?profile=hermes-cockpit)     │
 │  • Security guards + optional 9Router telemetry & TTS cache  │
 └───────────────┬──────────────────────────────────────────────┘
                 │ (Internal HTTP & WS)
                 ▼
 ┌──────────────────────────────────────────────────────────────┐
 │  HERMES AGENT BACKEND (Port 9119)                            │
 │  • hermes dashboard --host 127.0.0.1 --port 9119             │
 │  • Isolated profile database (~/.hermes/profiles/.../state.db)│
 │  • Multi-turn execution, skills, memory, and tools           │
 └──────────────────────────────────────────────────────────────┘
```

---

## Quick Start with Docker

```bash
git clone https://github.com/Marcel-mux/hermes-cockpit.git
cd hermes-cockpit
docker compose up -d
```

Open `http://<your-server-ip>:8088` in your browser.

---

## Manual Installation (Node.js)

### Prerequisites

- **Node.js** 22.13 or later for built-in `node:sqlite` without a feature flag.
- An active **Hermes Agent** installation running the dashboard backend.

### Steps

```bash
git clone https://github.com/Marcel-mux/hermes-cockpit.git
cd hermes-cockpit

npm ci
npm run build:web
npm start
```

### Running as a systemd Service (Linux)

Create `/etc/systemd/system/hermes-cockpit.service`:

```ini
[Unit]
Description=Hermes Cockpit Web Service
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=/path/to/hermes-cockpit
ExecStart=/usr/bin/node server.mjs
Restart=always
RestartSec=3
Environment=PORT=8088
Environment=HERMES_HOST=127.0.0.1
Environment=HERMES_PORT=9119
Environment=HERMES_PROFILE=hermes-cockpit

[Install]
WantedBy=multi-user.target
```

Enable and start the service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now hermes-cockpit.service
```

---

## Configuration & Environment Variables

For a manual installation, copy `.env.example` to `.env` and run `node --env-file=.env server.mjs`. With Docker or systemd, set the variables in the service configuration.

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8088` | Port for the Cockpit web server |
| `HOST` | `0.0.0.0` | Bind host address |
| `HERMES_HOST` | `127.0.0.1` | Host where Hermes Agent dashboard is running |
| `HERMES_PORT` | `9119` | Port where Hermes Agent dashboard is listening |
| `HERMES_PROFILE` | `hermes-cockpit` | Default profile name used for mobile chat isolation |
| `HERMES_HOME` | `~/.hermes` | Path to Hermes home directory (for SQLite state inspection) |
| `NINEROUTER_HOME` | `~/.9router` | *(Optional)* Path to 9Router directory for quota telemetry |
| `NINEROUTER_URL` | `http://127.0.0.1:20128` | *(Optional)* Base URL for 9Router usage API |

---

## Secure Access via Tailscale

1. Install and sign in to [Tailscale](https://tailscale.com/) on both host and phone.
2. Expose port `8088` privately over HTTPS:
   ```bash
   sudo tailscale serve --bg 8088
   ```
3. Open `https://<your-node-name>.<your-tailnet>.ts.net` on your phone.
4. Tap **Add to Home Screen** / **Install App** to install **Hermes Cockpit** in fullscreen mode.

---

## Isolated Profile Setup in Hermes

```bash
hermes profile create hermes-cockpit --clone --description "Dedicated Mobile Cockpit"
```

Cockpit starts with the `hermes-cockpit` profile. Pick a profile in the sidebar or drawer to change it. Chat history, model selection, logs, skills, MCP servers and cron jobs use the selected profile. The last chat and message model cache are separate for each backend and profile. Local context and activity data require read access to that profile’s database.

On the web, Cockpit remembers backend details and uses the dashboard session cookie for password sign-in. Passwords, session tokens and WebSocket tickets stay out of local storage. Enter a manual token again after reloading if the dashboard cannot supply one. Native apps use Expo SecureStore.

---

## Development & Verification

```bash
# TypeScript type check
npm run typecheck

# Turn logic, REST and WebSocket clients, telemetry and the proxy.
# The proxy tests use a temporary SQLite database and a mock dashboard.
npm test

# Run only the turn-state tests
npm run test:turn

# Optional live status check with HERMES_MOBILE_URL and HERMES_MOBILE_TOKEN set
npm run test:api

# Build production web bundle + copy PWA shell & icons to dist/
npm run build:web

# Syntax check server and finalize script
node --check server.mjs && node --check scripts/finalize-web.mjs
```

---

## License

Licensed under the [MIT License](LICENSE).

<div align="center">
<sub>Built for the Hermes Agent ecosystem.</sub>
</div>
