# PHES Data Collector — Local Proxy Setup

The ONS and BoE APIs block direct browser requests (CORS).
This proxy runs locally and fetches the data server-side.

## Setup (one time)

Node.js is required — you already have it if you're building PHES.

No npm install needed — uses only Node built-ins (http, https, fs).

## Run

```bash
cd phes-proxy
node server.js
```

Then open **http://localhost:3000** in your browser.

## What it does

- Serves `collector.html` at `http://localhost:3000`
- Proxies ONS API calls via `GET /api/ons?code=D7G7`
- Proxies BoE API calls via `GET /api/boe?code=IUMABEDR`  
- Bulk fetches all 17 auto metrics via `GET /api/fetchall`

## Files

```
phes-proxy/
  server.js        ← run this
  collector.html   ← the data collection GUI
  README.md        ← this file
```

## After collecting data

Click **Export phes_data.json** in the Stats panel.
This JSON file is the input for Phase 2 (the visualisation GUI).
