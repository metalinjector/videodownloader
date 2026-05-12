# Video Downloader

A web service where you paste a video URL and get available resolutions with download buttons. Powered by yt-dlp on the backend — supports hundreds of sites including ctv.by, YouTube, VK, and more.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 8080)
- `pnpm --filter @workspace/video-downloader run dev` — run the frontend (port 21720)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- Frontend: React + Vite + Tailwind + shadcn/ui
- Video extraction: yt-dlp (Python, installed at `/home/runner/workspace/.pythonlibs/bin/yt-dlp`)
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `lib/api-spec/openapi.yaml` — API contract (source of truth)
- `artifacts/api-server/src/routes/video.ts` — video info + download route handlers
- `artifacts/video-downloader/src/pages/home.tsx` — main UI page
- `artifacts/video-downloader/src/entry.tsx` — Vite entry point (renamed from main.tsx; no JSX/TS syntax so it works even if served raw)
- `artifacts/video-downloader/vite.config.ts` — includes `forceTransformPlugin` and `runtimeErrorOverlay` filter (see Gotchas)
- `lib/api-client-react/src/generated/` — generated React Query hooks (do not edit)
- `lib/api-zod/src/generated/` — generated Zod schemas (do not edit)

## Architecture decisions

- yt-dlp runs as a child process on the server; video streams are piped directly to the HTTP response for downloads.
- Download triggered by setting `window.location.href` so the browser handles the file download natively.
- Only video-bearing formats are shown (filters out audio-only during info extraction); formats are deduplicated by resolution+ext.
- No database needed — stateless service.

## Product

Paste any video URL → see available resolutions and formats → click Download to save the video. Supports hundreds of sites (YouTube, VK, ctv.by, etc.) through yt-dlp.

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

- yt-dlp must be installed via `python3 -m pip install yt-dlp` if the environment is reset.
- Some sites (e.g. ctv.by which uses VK player) may require an updated yt-dlp or may have geo/auth restrictions.
- Run `pnpm --filter @workspace/api-spec run codegen` after every OpenAPI spec change.
- **Cold-start crash fix**: Replit's proxy can serve the raw (untransformed) TypeScript entry file to the browser during the brief Vite startup window, causing "Failed to resolve module specifier" errors and a false "crashed" notification. Fixed by two mechanisms in `vite.config.ts`:
  1. `forceTransformPlugin` — a custom Vite dev-server middleware that intercepts `/src/*.tsx?` requests and forces `server.transformRequest()` before responding (prevents raw file from ever reaching the browser).
  2. `runtimeErrorOverlay({ filter })` — filters out "Failed to resolve module specifier" errors so they never trigger the parent-frame crash notification (belt-and-suspenders).

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
