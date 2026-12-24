# OASIS LABEL STUDIO

Production-grade barcode, label, traceability, cartonization, DPL, finance bridge, shipping & gate scan system for **Oasis Baklawa**.

## Stack
React · TypeScript · Tailwind · Supabase JS client · Vite

## Setup
1. Copy `.env.example` to `.env` and fill in your **existing Oasis Baklawa Central** Supabase credentials:
   ```
   VITE_SUPABASE_URL=...
   VITE_SUPABASE_ANON_KEY=...
   ```
2. Database schema and RLS are owned by **oasis-supabase-core** — do not run SQL from this repo against production. Historical reference scripts are archived under `docs/archive/db-schema/` (documentation only).
3. `npm install && npm run dev`

Production deployments **must** set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`; the app fails closed without them (`AuthGate`).

## Printing to a real thermal label printer

TSPL/ZPL commands are generated client-side (`src/lib/printerCommands.ts`) but a
browser cannot open a raw TCP socket to a networked label printer itself. The
**local print bridge** closes that gap:

1. On the machine physically connected to (or on the same LAN as) the printer, run:
   ```
   node scripts/print-bridge.mjs
   ```
   It listens on `http://127.0.0.1:9191` by default (`--port`, `--bind`, or
   `PRINT_BRIDGE_PORT`/`PRINT_BRIDGE_BIND` env vars to change either).
2. In **Printer Management** (`/printers`), open a printer's Calibrate drawer and
   set its **bridge URL**, **host/IP**, and **port** (almost always `9100` for
   TSC/Zebra/XPrinter). Leave host blank to keep using copy-to-clipboard for
   that printer.
3. **Test Print** on that printer's card, and **Send** on the TSPL/ZPL command
   cards in Label Template Library, now go straight to the printer via the
   bridge instead of only copying to clipboard.

The bridge binds to `127.0.0.1` by default — only reachable from the same
machine. Don't bind it to `0.0.0.0` on a shared or untrusted machine, since any
page loaded in that machine's browser can call it.

## Database safety
- Canonical `ols_*` schema, RLS, and Edge Functions are maintained in **oasis-supabase-core**.
- Trace calls Core `trace_*` RPCs for mutations; direct client writes to `ols_*` tables are being removed.
- Local development may use the in-browser demo store when env vars are unset; **production builds require Supabase configuration**.

## Portability
No Lovable Cloud dependency. Works on GitHub, Codex, Cursor, Vercel out of the box.
