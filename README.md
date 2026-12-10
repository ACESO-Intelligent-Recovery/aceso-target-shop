# Aceso Target Shop

This is the target e-commerce application monitored by the **AcesoLoop** system. It is a purpose-built Next.js 15 (App Router) reference shop used to demonstrate automated detection, investigation, and repair.

## Architecture
- **Framework:** Next.js 15 (App Router) + TypeScript
- **Database:** PostgreSQL (Neon) with Drizzle ORM
- **Deployment:** Vercel Hobby

## Telemetry & Monitoring
This application emits real telemetry data which is consumed by the AcesoLoop control plane:
- **PostHog:** Behavioral analytics, feature flags, and session replays.
- **Sentry:** Error tracking and exceptions.
- **Playwright:** Synthetic traffic generation (login, search, checkout) running via GitHub Actions.

## Lab shop additions (`lab-shop-v1`)

The `lab-shop-v1` line adds server-side parts on top of `watched-shop-v1`:

- **Saved state** (`lib/server/store.ts`): placed orders and promo redemptions, kept on the server. In memory by default (a fresh start begins empty); set `LAB_SHOP_DATA_DIR` to keep it in `<dir>/lab-shop-state.json`. Updates run one at a time.
- **Proxy** (`proxy.ts`, Next.js 16's name for middleware): gives every browser a `lab_sid` session cookie, sends signed-out shoppers from `/orders` to `/login?next=...`, rejects API writes that are not JSON (415) or come from another site (403), and adds `x-request-id`.
- **API routes**: `GET /api/shipping/quote?zip=`, `POST /api/promo/validate`, `POST /api/orders` and `GET /api/orders` (signed-in history), `GET /api/orders/[id]`. Prices, shipping and discounts are worked out on the server (`lib/server/order-service.ts`) with the same rules the checkout page shows (`lib/pricing.ts`, `lib/shipping.ts`, `lib/promos.ts`).
- **Pages**: checkout gets a delivery-method choice and a promo code field and places the order through the API; `/orders` lists the signed-in account's orders.

Standard delivery stays free and tax stays 8%, so the existing journeys and their totals are unchanged.

## Development

```bash
# Install dependencies
pnpm install

# Run the development server
pnpm run dev
```

> **Note on Branching:** 
> Do not merge faults directly into `main`. Inject bugs using feature flags or on separate throwaway branches so the `main` branch remains healthy.
