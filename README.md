<div align="center">

# ⬡ CASSANDRA

### Global Intelligence, Reconnaissance & AI Forecasting

[![Next.js](https://img.shields.io/badge/Next.js-16-black?style=for-the-badge&logo=next.js)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://typescriptlang.org)
[![MapLibre](https://img.shields.io/badge/MapLibre_GL-GPU_Rendered-396CB2?style=for-the-badge)](https://maplibre.org)
[![License](https://img.shields.io/badge/License-MIT-D4AF37?style=for-the-badge)](LICENSE)

**A real-time global intelligence dashboard that aggregates live flight tracking, CCTV networks, earthquake monitoring, conflict zone mapping, and 24/7 news feeds into a single GPU-accelerated interface — then forecasts what happens next, entirely on your own hardware.**

**Building an agent?** One local call gives it the whole live state of the planet plus those forecasts, and the same surface is exposed over MCP as native tools. → [For agents](#for-agents--give-your-agent-eyes-on-the-planet)

Originally forked from [simplifaisoul/osiris](https://github.com/simplifaisoul/osiris) (MIT) and now developed independently — see [Origin & Attribution](#origin--attribution) below. Not affiliated with the upstream project's live demo, Patreon, or Discord.

</div>

---

## Overview

Cassandra is a production-grade OSINT platform that provides situational awareness — and AI-driven forecasting — across multiple intelligence domains. Built with Next.js 16 and MapLibre GL, every data point is rendered via WebGL for 60fps performance even with thousands of concurrent entities on-screen.

### Key Capabilities

| Domain | Data Points | Sources |
|--------|------------|---------|
| **Aviation** | Commercial, Private, Military, Jets | OpenSky Network |
| **Maritime** | Live AIS vessels, 39 Global Ports, 10 Chokepoints | aisstream.io (keyed) + Static Naval Intel |
| **CCTV** | 2,000+ Cameras | TfL, WSDOT, Caltrans, NYC DOT, VicRoads + more |
| **Seismic** | Real-time M2.5+ | USGS Earthquake API |
| **Fires** | Active Hotspots | NASA FIRMS |
| **News** | 24/7 Live Streams + geolocated wire coverage | 25+ Global Broadcasters, GDELT |
| **Weather** | Severe Events, US polygon warnings, Air Quality | NASA EONET, NWS, OpenAQ |
| **Space** | Solar Weather, Satellites | NOAA SWPC, N2YO |
| **Cyber** | CVE Threats, Malware & Ransomware Victims, Vulnerability Scanning | NVD, ransomware.live, Custom Scanner |
| **Conflict** | 13 Active Zones, Ukraine frontline movement | Static OSINT Intel, [DeepStateMap](https://deepstatemap.live) |
| **Crypto** | BTC + ETH Wallet Tracing, OFAC SDN Match | blockstream.info, Blockscout, OpenSanctions |
| **Sanctions** | Person / Org / Vessel SDN Search | OpenSanctions (US OFAC SDN mirror) |
| **Telegram OSINT** | Geoparsed Posts from Public Channels | `t.me/s/<channel>` web preview |
| **Connectivity** | Internet Outage Detection (country-level) | [IODA](https://ioda.live) (CAIDA / Georgia Tech Research Corporation) |
| **Markets** | Equities, commodities, crypto, prediction-market odds | Yahoo-style quotes, Polymarket |
| **Humanitarian** | Displacement, food security, disease outbreaks, civil unrest | UNHCR, WFP HungerMap, WHO, GDELT |
| **Economic** | GDP growth, unemployment, poverty | World Bank |
| **Censorship** | Network interference measurements | OONI |
| **Forecasting** | 24h / week / month / year predictions with a 4-persona swarm | Local LLM (see below) |

> **IODA data note:** IODA's data is licensed by CAIDA/Georgia Tech Research Corporation for academic research and education purposes; other use requires permission from their respective technology-licensing offices. Used here as a personal, non-commercial signal only. See [`ioda-api`'s LICENSE](https://github.com/InetIntel/ioda-api/blob/master/LICENSE) for the full terms.

---

## Architecture

```
┌─────────────────────────────────────────────────┐
│                 CASSANDRA CLIENT                 │
│  ┌──────────┐  ┌──────────┐  ┌───────────────┐ │
│  │ MapLibre  │  │  HUD     │  │  RECON Toolkit│ │
│  │  GL (GPU) │  │ Panels   │  │  Port Scan    │ │
│  │  WebGL    │  │ Layers   │  │  DNS / WHOIS  │ │
│  │  Render   │  │ Controls │  │  Vuln Scanner │ │
│  └──────────┘  └──────────┘  └───────────────┘ │
├─────────────────────────────────────────────────┤
│               NEXT.JS API ROUTES                 │
│  Live layers                                     │
│   /api/flights  /api/earthquakes  /api/cctv     │
│   /api/news     /api/fires        /api/maritime │
│   /api/gdelt    /api/satellites   /api/weather  │
│   /api/markets  /api/ransomware   /api/unrest   │
│   /api/frontlines  /api/displacement  …          │
│  RECON      /api/osint/*  /api/scanner          │
│  Oracle     /api/oracle/*  (predict · chat ·    │
│              scorecard · state/stream SSE)      │
│  Agent      /api/agent/view  /api/agent/events  │
│  Worker     /api/events  /api/watchlists        │
├─────────────────────────────────────────────────┤
│           MCP SERVER (stdio, mcp/)               │
│  7 tools over the Agent + Oracle routes          │
├─────────────────────────────────────────────────┤
│              EXTERNAL DATA SOURCES               │
│  OpenSky · USGS · NASA · NOAA · TfL · NVD      │
│  GDACS · EONET · FIRMS · N2YO · RSS Feeds      │
│  blockstream.info · Blockscout · OpenSanctions  │
│  t.me public previews                            │
└─────────────────────────────────────────────────┘
```

---

## Features

### AI Oracle — forecasting, not just monitoring

Cassandra assembles every live feed into a single world brief, hands it to a **local** LLM, and asks what happens next across four horizons: **24h, week, month, and year**. Each forecast carries a probability, one-sentence reasoning grounded in the snapshot, and a location plotted on the map.

Forecasts are then re-judged by a **four-persona swarm** — Strategist (geopolitics), Economist (markets), Naturalist (disasters and health), and Skeptic (base rates, the calibration brake). Each votes independently through its own lens, and the consensus replaces the base estimate. When they disagree by 20+ points the forecast is flagged **SPLIT**, so visible disagreement is a feature rather than something averaged away. Personas can each run a different local model via `SWARM_MODELS`.

A **Brier scorecard** tracks calibration per persona. Only 24h forecasts auto-resolve, via a keyword-overlap check against Cassandra's own event log — an honest self-consistency heuristic, deliberately *not* a claim of external ground truth. Longer horizons stay pending until resolved manually.

Runs on any OpenAI-compatible endpoint, so **[Ollama](https://ollama.com) and [LM Studio](https://lmstudio.ai) both work with no code changes** — point `OSIRIS_ORACLE_BASE_URL` at either. Nothing leaves the machine.

> On modest hardware, model choice matters more than model size. A full run — every feed, the base forecast, and all four persona votes — takes ~2 minutes on a small local model, against roughly 5 minutes for a 9B model on a 16 GB machine that it also nearly fills. If forecasts come back as generic "fallback" text, the model returned unparseable JSON — try a different one before raising timeouts.

### For agents — give your agent eyes on the planet

Most agents are blind to the real world. Point one at Cassandra and it gets the live state of the planet plus the forecasts above, as native tools.

**One call gets you everything:**

```bash
curl http://localhost:4000/api/agent/view
```

That returns a prose summary, every live event grouped by domain with coordinates, the active domains, and current forecasts.

**Or query events with filters** instead of pulling the world and filtering yourself:

```bash
curl 'http://localhost:4000/api/agent/events?domain=conflict&min_salience=0.7&limit=20'
```

Filters are `domain`, `source`, `min_salience`, `since` (epoch ms) and `limit`. Every response carries `domains_available` and `sources_available`, so an agent can discover what it may filter on rather than guessing.

**MCP server** — the whole surface is also exposed over stdio, so Claude Code, Claude Desktop, Codex, or any MCP client gets Cassandra as native tools: `world_brief`, `get_events`, `get_predictions`, `ask_oracle`, `get_scorecard`, `predict_now`, `resolve_prediction`.

```bash
claude mcp add --scope user cassandra -- node /path/to/cassandra/mcp/server.mjs
```

Any other client takes the same command/args pair; point it elsewhere with `CASSANDRA_URL`. The server is a thin proxy, so Cassandra itself must be running.

The world snapshot is **cached and kept warm** — a cold build fans out across every feed and takes seconds, but subsequent reads are served in about 10ms, and a stale cache is served immediately while it refreshes behind. Concurrent callers share one refresh, so a polling agent can't stampede the upstream feeds. Oracle runs deliberately bypass the cache and always read live.

### Background worker — alerts, watchlists, daily briefing

Set `OSIRIS_WORKER=1` on exactly one instance to enable persistent loops the serverless model can't run:

- **Event log** — feeds are polled, de-duplicated, and written to local SQLite, giving `/api/events` a temporal replay source (`?since=24h&bbox=…`)
- **Watchlists** — geographic areas of interest via `/api/watchlists`; newly-ingested events matching one fire an alert
- **Daily briefing** — compiles an AI intelligence briefing once a day, deliverable to your phone via [ntfy](https://ntfy.sh)
- **World cache warming** — keeps the agent snapshot hot

> Event ingest currently covers the news feed; other layers are read live rather than logged.

### Intelligence Layers
- **31 toggleable data layers** with real-time entity counts
- **GPU-accelerated rendering** — all map data rendered via WebGL, not DOM
- **Progressive loading** — data fetched on-demand when layers are activated
- **Viewport-aware** — only loads relevant data for the visible region

### RECON Toolkit
Seventeen tools in one panel. Everything below is **keyless** unless noted.

**Infrastructure**
- **Port Scanner** — TCP connect scan with service fingerprinting *(needs the scanner backend)*
- **IP Sweep** — range sweep for live hosts *(needs the scanner backend)*
- **DNS Lookup** — full record resolution (A, AAAA, MX, NS, TXT, CNAME)
- **Subdomains** — subdomain enumeration
- **WHOIS** — domain/IP registration data (auto-cross-checked against OFAC SDN)
- **BGP / ASN Route** — prefix, ASN and upstream lookup via [bgpview.io](https://bgpview.io)
- **SSL/TLS Inspector** — certificate chain analysis
- **Certificate Transparency** — every issued cert for a domain via [crt.sh](https://crt.sh), a fast way to surface forgotten subdomains
- **HTTP Headers** — security-header inspection
- **Tech Detect** — stack fingerprinting

**Threat & exposure**
- **IP Intelligence** — geolocation, ASN, threat reputation (auto-cross-checked against OFAC SDN)
- **Shodan InternetDB** — open ports, CVEs and tags for an IP via Shodan's free [InternetDB](https://internetdb.shodan.io) (no Shodan key required)
- **Vulnerability Scanner** — CVE lookup against the NVD database
- **Threat Feeds** — reputation and IOC matching
- **Data Leaks** — breach exposure for an email via [XposedOrNot](https://xposedornot.com)

**Identity & attribution**
- **GitHub Recon** — account profile, recent repositories and activity
- **Phone Intel** — number validation, carrier and region (libphonenumber + area-code geolocation)
- **MAC Address** — OUI vendor lookup via [macvendors.co](https://macvendors.co)
- **Crypto Wallet Trace** — BTC + ETH lookup (balance, tx history, OFAC SDN sanctions flag)
- **OFAC Sanctions Search** — query persons, organizations, vessels and aircraft against the US OFAC SDN list

### Live Broadcast Network
- **25+ live 24/7 news streams** from global broadcasters
- Click any news dot on the map to open the live stream
- Feeds from NBC, CBS, ABC, Sky News, Al Jazeera, France 24, NHK, WION, and more

### Telegram OSINT Layer
- **Public-channel feed** scraped from the unauthenticated `t.me/s/<channel>` web preview — no Bot API token, no MTProto
- Default curated set of 5 channels (EN + RU/UA war reporting), overridable via `OSIRIS_TELEGRAM_CHANNELS`
- Posts are geoparsed against a multilingual place dictionary (EN + Cyrillic + Arabic) and plotted on the map
- Click any cyan dot to read the post and jump to the original on Telegram

### Crypto Wallet Intelligence
- **BTC** lookups via [blockstream.info](https://blockstream.info) (Esplora API, keyless)
- **ETH** lookups via [Blockscout](https://github.com/blockscout/blockscout)'s public ETH instance (`eth.blockscout.com`, keyless)
- Every lookup is cross-checked against the OFAC SDN sanctioned-address list (mirrored from [`0xB10C/ofac-sanctioned-digital-currency-addresses`](https://github.com/0xB10C/ofac-sanctioned-digital-currency-addresses))
- Sanctioned wallets surface a red **SANCTIONED — OFAC SDN** badge in the RECON panel

### OFAC SDN Cross-Check
- Standalone `SANCTIONS` tab in the RECON toolkit — full-text search across persons, organisations, vessels and aircraft
- WHOIS and IP-intel routes auto-cross-check registrant / ASN-owner names against the SDN list and surface an inline alert
- Data sourced from [OpenSanctions](https://www.opensanctions.org) (CC-BY 4.0) — keyless, ~7 MB cached in-memory for 24h

### Region Dossier
Right-click anywhere on the map to resolve that coordinate to a country and pull an instant dossier — name, capital, population, area and region via [RestCountries](https://restcountries.com), assembled alongside whatever live signals are currently active there.

### Supply-Chain Risk Overlay
Intersects live hazards — earthquakes, fires, conflict zones — against static Tier 1/2 supplier coordinates, surfacing which suppliers currently sit inside an active threat radius.

### Polybolos SDK — push your own entities in
External systems can merge their own tracks into the common operating picture rather than only consuming Cassandra's:

- `POST /api/sdk/ingest` — push entities (`{ source, apiKey, entities[] }`, each with `id` and `position`)
- `GET /api/sdk/stream` — Server-Sent Events stream of normalized entities

Ingest is **fail-closed**: with `SDK_INGEST_KEY` unset the endpoint returns `503` and accepts nothing.

### Conflict Zone Monitoring
- **13 active conflict/tension zones** with severity-coded warning markers
- Active Wars: Ukraine, Gaza, Sudan, Myanmar, DRC, Yemen
- High Tension: Syria, Lebanon, Sahel, Somalia, Red Sea
- Elevated: Taiwan Strait, Korean DMZ

### Performance Optimized
- **75% reduction in edge requests** vs initial release
- Aggressive polling relaxation (15-30 min intervals for stable data)
- Static data served from memory (zero external API calls for news feeds)
- `layerFetchedRef` prevents duplicate API requests

---

## Quick Start

```bash
git clone https://github.com/toshon-jennings/cassandra.git
cd cassandra
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000)

### Docker / Self-Hosting

```bash
git clone https://github.com/toshon-jennings/cassandra.git
cd cassandra
cp .env.example .env      # optional — configure keys / port
docker compose up -d
```

Open [http://localhost:3000](http://localhost:3000). The image is a multi-stage
`node:22-alpine` standalone build (~220 MB, non-root). The compose file also
carries CasaOS app metadata (`x-casaos:`) for one-click install on
[CasaOS](https://casaos.io). See **[DOCKER.md](DOCKER.md)** for the full Docker,
CasaOS and API-key guide.

> This fork doesn't publish a prebuilt image — build from source above. (The
> upstream [simplifaisoul/osiris](https://github.com/simplifaisoul/osiris)
> publishes one at `ghcr.io/aiacos/osiris`, but that's upstream's code, not
> this fork's.)

**Custom port** — the container always listens on `3000`; set `OSIRIS_PORT` in
`.env` to change the published host port (e.g. `OSIRIS_PORT=3005`) without
editing the compose file.

### Environment Variables

Cassandra works **partially without any API keys** — all core feeds use public,
keyless sources. Copy [`.env.example`](.env.example) to `.env` and set only
what you need:

```env
# Published host port (container always listens on 3000). Default: 3000
OSIRIS_PORT=3000

# RECON scanner backend.
# SCANNER_KEY must match the backend's OSIRIS_KEY — generate with: openssl rand -hex 32
SCANNER_URL=
SCANNER_KEY=

# Optional, for higher rate limits / future sources (see DOCKER.md for signup links)
FIRMS_API_KEY=                # NASA FIRMS  — firms.modaps.eosdis.nasa.gov/api/map_key/
OPENSKY_CLIENT_ID=            # OpenSky OAuth2 (since Mar 2025) — opensky-network.org
OPENSKY_CLIENT_SECRET=
N2YO_API_KEY=                 # N2YO satellites — n2yo.com (Profile → API key)
AIS_API_KEY=                 # aisstream.io maritime

# ── AI Oracle (any OpenAI-compatible endpoint; nothing leaves the machine) ──
OSIRIS_ORACLE_BASE_URL=http://localhost:11434/v1   # Ollama default; LM Studio is :1234/v1
OSIRIS_ORACLE_API_KEY=ollama                       # LM Studio ignores the value
OSIRIS_ORACLE_MODEL=llama3.1                       # must be a model you actually have
OSIRIS_ORACLE_TIMEOUT_SEC=300                      # local CPU inference is slow
OSIRIS_ORACLE_PREDICTIONS_PER_HORIZON=3
OSIRIS_ORACLE_SWARM_MAX_TOKENS=3000                # see note below
SWARM_MODELS=                                      # e.g. Strategist:llama3.1:70b,Skeptic:qwen3:8b

# ── Agent API ──
CASSANDRA_WORLD_TTL_SEC=300   # how long the cached world snapshot stays servable

# ── Background worker (set on exactly ONE instance) ──
OSIRIS_WORKER=1
ALERT_WEBHOOK_URL=            # where alerts + the daily briefing get POSTed (ntfy works)

# ── Polybolos SDK ingest (fail-closed: unset = endpoint disabled, returns 503) ──
SDK_INGEST_KEY=               # generate with: openssl rand -hex 32
```

> Without `SCANNER_URL`/`SCANNER_KEY` the RECON toolkit returns `503`; every
> other layer works out of the box. `.env` is gitignored — only the template is committed.

> **If persona votes come back empty,** raise `OSIRIS_ORACLE_SWARM_MAX_TOKENS`. Each persona
> judges every forecast in one call, and reasoning models spend their thinking out of that same
> budget while returning it in `reasoning_content` — which never reaches the reply. Too low a
> budget and the persona emits nothing, its vote is dropped, and the swarm quietly degrades to
> the unjudged forecast. Measured on one small reasoning model: at 800 tokens, 797 went to
> reasoning and zero votes came back.

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 16 (App Router, Turbopack, `output: 'standalone'`) |
| Language | TypeScript 5 |
| Map Engine | MapLibre GL JS (WebGL) |
| Animations | Framer Motion |
| Icons | Lucide React |
| Styling | Custom CSS Design System |
| Persistence | SQLite (`node:sqlite`) — event log, oracle runs, prediction scores |
| AI | Any OpenAI-compatible local endpoint (Ollama, LM Studio) |
| Agent interface | Model Context Protocol (stdio) |
| Deployment | Docker / CasaOS self-host, or any Node host |

> The background worker (event ingest, alerts, daily briefing) needs a **persistent** server and
> local SQLite, so it doesn't run on serverless/edge platforms. The dashboard and read APIs deploy
> anywhere; set `OSIRIS_WORKER=1` only where a long-lived process is available.

---

## Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `F` | Fullscreen |
| `L` | Layers panel |
| `M` | Markets panel |
| `I` | Entity intel panel |
| `C` | Supply-chain risk panel |
| `S` | Search |
| `R` | Reset view |
| `G` | Toggle globe / flat projection |
| `Ctrl`/`Cmd` + `F` | Find |
| `Escape` | Close panels |

---

## License

MIT — see [LICENSE](LICENSE) for details.

---

## Origin & Attribution

This project began as a fork of [simplifaisoul/osiris](https://github.com/simplifaisoul/osiris), released under the MIT License. Full credit to the original author for the initial dashboard, RECON toolkit, and data-layer architecture.

Since forking, this repository has diverged with its own feature set (an AI forecasting/oracle layer, server-side API key management, additional world-indicator data sources, and more) and is maintained independently. It is **not affiliated with, endorsed by, or supported through** the upstream project's live demo, Patreon, or Discord — please don't direct support requests or donations for this fork to those channels.

If you're looking for the original project, its live demo, or its community, visit [github.com/simplifaisoul/osiris](https://github.com/simplifaisoul/osiris).

</div>
