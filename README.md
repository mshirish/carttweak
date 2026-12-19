<h1 align="center">CartTweak</h1>

<p align="center">Shirish · Adnan · Dikshya · Rojesh</p>

![CartTweak walkthrough showing shopping list entry, nutrition goals, a budget, and a grocery swap](brag-output/brag.gif)

This 20-second demonstration uses illustrative sample nutrition and prices.

[Watch the video with music](brag-output/brag.mp4) · [Poster](brag-output/brag.jpg) · [Share copy](brag-output/share-copy.txt)

**Grocery swaps that fit your nutrition goals and your budget.**

CartTweak takes a shopping list or receipt and suggests up to five swaps for your next grocery trip. Pick a store, keep the price limit on Automatic (no limit) or set a budget for the whole trip, and aim for more fiber or protein, or less added sugar or sodium.

![CartTweak results showing two grocery swaps, their fiber gains, and the checkout price difference](docs/screenshots/1280-07-results-fiber.png)

## What you can do

- **Start with what you buy.** Paste a list, try the demo list, or scan a Walmart receipt. Receipt photos are processed in your browser.
- **See the trade-offs.** Compare nutrition per 100 g or 100 mL ("est." when added sugar is missing and total sugars are compared instead) and see the checkout difference based on whole packages. Promotions are shown separately.
- **Know why an item wasn't swapped.** Each item gets a short reason, such as no healthier option, a missing label, or the five-swap limit.
- **Keep the swaps you like.** Accept or skip suggestions and save your trip in your browser.

## Run locally

1. Install dependencies with `npm ci` using Node.js 22.12 or later.
2. Copy `.env.example` to `.env`. For live planning, set `KROGER_CLIENT_ID`, `KROGER_CLIENT_SECRET`, and `FDC_API_KEY`. The Kroger app needs the `product.compact` scope.
3. Run `npm run dev` and open [CartTweak on localhost](http://localhost:5173).

Run `npm test` for the Vitest suite and `npm run typecheck` for TypeScript checks.

## How it works

Kroger supplies store-specific prices and package sizes. CartTweak matches USDA FoodData Central nutrition records by barcode. The React app lives in `web/`, the Hono API in `server/`, and the swap engine in `shared/`.

[Data sources and coverage](docs/DATA_SOURCES.md) · [Design decisions](docs/DECISIONS.md) · [Sample receipt](docs/samples/sample-receipt.png)
