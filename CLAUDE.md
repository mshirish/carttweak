# carttweak

## Active plan
`plans/swap-quality.md` (Automatic price + better swap coverage)

## Stack
- TypeScript npm workspaces: `shared/` (swap engine), `server/` (API, Kroger + USDA FDC), `web/` (Vite + React), `scripts/`
- APIs: Kroger (products/prices), USDA FoodData Central (nutrition); keys in `.env`
- Tests: Vitest (+ Testing Library, jsdom)

## Commands
- `npm test` — Vitest, all workspaces
- `npm run typecheck` — tsc root + web
- `npm run dev` — server + web (Vite)
- `npm run smoke:plan` — live Kroger/FDC plan run over `docs/demo-list.txt` (needs `.env`)
- `npm run build -w @carttweak/web` — web prod build
