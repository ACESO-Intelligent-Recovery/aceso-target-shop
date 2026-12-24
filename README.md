# Aceso Target Shop

Aceso Target Shop is a monitored, full-stack e-commerce reference application built for the **AcesoLoop** autonomous recovery system. It provides a realistic shop experience with a deterministic catalogue and emits behavioral and error signals that AcesoLoop agents can detect, investigate, and use to validate repairs.

The application demonstrates a complete closed-loop workflow: synthetic journeys exercise the product flows, PostHog and Sentry capture signals, and canary-gated changes are verified before promotion.

## Features

- Browse 30 deterministic products across electronics, apparel, home, books, and outdoor categories
- Search products and filter the catalogue by category
- View product details and available size or delivery information
- Add products to a persistent in-browser cart
- Complete a checkout and view the order-success page
- Choose delivery options and apply promo codes
- View signed-in order history
- Sign in with a test account
- Emit PostHog funnel events and Sentry error telemetry
- Run synthetic Playwright journeys for login, search, product, and checkout flows

### Lab Shop Server Features

The lab-shop line adds server-side state and APIs on top of the watched-shop base:

- **Saved state** (`lib/server/store.ts`) keeps placed orders and promo redemptions on the server. State is in memory by default; set `LAB_SHOP_DATA_DIR` to persist it in `<dir>/lab-shop-state.json`.
- **Proxy protection** (`proxy.ts`) issues a `lab_sid` session cookie, redirects signed-out shoppers from `/orders` to `/login?next=...`, rejects non-JSON API writes and cross-site API writes, and adds `x-request-id`.
- **Server pricing** (`lib/server/order-service.ts`) calculates prices, shipping, taxes, and discounts consistently with `lib/pricing.ts`, `lib/shipping.ts`, and `lib/promos.ts`.
- **Server APIs** provide shipping quotes, promo validation, order creation, signed-in order history, and individual order lookup.

Standard delivery remains free and tax remains 8%, preserving the existing journeys and totals.

## Tech Stack

- **Framework:** Next.js 16 App Router with React 19
- **Language:** TypeScript
- **Styling:** Tailwind CSS 4
- **Package manager:** pnpm
- **Analytics:** PostHog
- **Error monitoring:** Sentry
- **Browser testing:** Playwright
- **Unit testing:** Vitest
- **Linting:** ESLint
- **Deployment:** Vercel

## Application Routes

| Route | Purpose |
| --- | --- |
| `/` | Storefront and featured products |
| `/search` | Product search and category filtering |
| `/product/[id]` | Product details |
| `/cart` | Shopping cart |
| `/checkout` | Checkout flow |
| `/order-success` | Completed order confirmation |
| `/login` | Synthetic test login |
| `/orders` | Signed-in order history |

## Getting Started

### Prerequisites

- Node.js 20 or newer
- pnpm 12 or newer

### Installation

```bash
pnpm install --frozen-lockfile
```

### Environment Variables

Copy the example environment file and add credentials only in a local or deployment environment:

```bash
cp .env.example .env.local
```

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_POSTHOG_KEY` | PostHog project API key |
| `NEXT_PUBLIC_POSTHOG_HOST` | PostHog ingestion host |
| `NEXT_PUBLIC_SENTRY_DSN` | Sentry browser/server DSN |
| `LAB_SESSION_SECRET` | Signs session cookies: a random value of at least 16 characters. A hosted deployment does not build or run without it; local runs use a development default |
| `BASE_URL` | Base URL used by Playwright tests |

### Run Locally

```bash
pnpm dev
```

The application is available at [http://localhost:3000](http://localhost:3000).

## Validation

Run the project checks with:

```bash
pnpm tsc --noEmit
pnpm eslint .
pnpm test
pnpm test:e2e
```

For a production build:

```bash
pnpm build
```

## Telemetry and Recovery

- **PostHog** tracks shopping journeys and funnel events such as `checkout_completed` and `search_performed`.
- **Sentry** collects runtime exceptions and exposes a smoke-test route at `/api/sentry-smoke`.
- **Playwright** exercises critical user journeys and can be scheduled through GitHub Actions.
- **AcesoLoop configuration** is maintained in [`.aceso/product.yaml`](.aceso/product.yaml), including protected routes, patch policy, and telemetry settings.

See [`.env.example`](.env.example) for the supported telemetry and test configuration.

## Branch and Fault Testing Policy

The `main` branch should remain healthy and releasable. Do not commit experimental faults directly to it.

When testing recovery behavior:

1. Create a separate feature or throwaway branch.
2. Use feature flags for recoverable checkout and search changes.
3. Keep authentication and payment implementation human-reviewed.
4. Run unit, lint, typecheck, build, and end-to-end validation before creating a pull request.
5. Verify telemetry and canary behavior before promoting a change.
