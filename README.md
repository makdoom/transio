# Transio

Fast, anonymous, zero-knowledge encrypted file sharing in the browser.

Transio lets anyone send a file to a friend, colleague, or their own nearby device (such as phone-to-laptop) without creating an account or trusting a server with plaintext files or filenames.

---

## How It Works

1. **Client-side encryption:** The browser generates a 256-bit `AES-GCM` **Decryption Key** (with 96-bit IVs) using the Web Crypto API and encrypts both the file bytes (**Encrypted Blob**) and `{ filename, mimeType }` (**Encrypted Metadata**) locally before anything leaves the device.
2. **Key stays in the URL `#fragment`:** The **Decryption Key** is placed exclusively in the URL `#fragment`, which browsers never send to servers—so the server never sees the key, plaintext contents, filename, or MIME type.
3. **Direct object storage upload:** The **Encrypted Blob** is uploaded directly to Cloudflare R2 via a presigned `PUT` URL (up to 100 MB per **Share**).
4. **Explicit recipient download:** Opening a **Share Link** (or scanning the client-generated QR code) shows only non-sensitive **Share** status, encrypted size, and time remaining before expiry. Fetching and decrypting only happens when the recipient clicks **Download & Decrypt**—preventing chat link-preview bots from triggering downloads.
5. **Automatic 24-hour expiry:** Every **Share** expires automatically after 24 hours, and abandoned `pending` uploads are never served as active Shares.

---

## Tech Stack

- **Monorepo:** `pnpm` workspaces (`apps/*`)
- **Frontend (`apps/web`):** React 19, TypeScript, Vite, Tailwind CSS v4, Radix UI, Axios, `qrcode` (client-side QR generation), Vitest + Testing Library
- **Backend (`apps/api`):** Fastify 5, TypeScript, Drizzle ORM, PostgreSQL (`postgres`), AWS SDK S3 + S3 Request Presigner (Cloudflare R2), Vitest
- **Database:** PostgreSQL 17 (`docker-compose.yml`)
- **Tooling:** `oxlint`, `husky`, `tsx`

---

## Project Structure

```text
transio/
├── apps/
│   ├── api/                 # Fastify API server, Drizzle schema & tests
│   └── web/                 # React + Vite web app & Web Crypto E2EE client
├── docs/
│   └── adr/                 # Architecture Decision Records
├── scripts/
│   └── deploy-wizard.sh     # Interactive deployment setup helper
├── docker-compose.yml       # Local PostgreSQL 17 container
├── GLOSSARY.md              # Domain terminology
├── PRODUCT.md               # Product purpose, boundaries & principles
└── package.json             # Workspace scripts
```

---

## Local Development

### Prerequisites

- **Node.js** (v22+ recommended)
- **pnpm** (`12.14.0`)
- **Docker** (for local PostgreSQL)

### Setup

1. **Install dependencies:**

   ```bash
   pnpm install
   ```

2. **Create your environment file:**

   ```bash
   cp .env.example .env
   ```

3. **Start PostgreSQL:**

   ```bash
   pnpm db:up
   ```

4. **Push the database schema:**

   ```bash
   pnpm --filter @transio/api db:push
   ```

5. **Start the API and web dev servers** (in separate terminals):

   ```bash
   pnpm dev:api
   ```

   ```bash
   pnpm dev:web
   ```

   - Web app: `http://localhost:5173`
   - API server: `http://localhost:3001`

---

## Environment Variables

Default local values are provided in [`.env.example`](.env.example):

| Variable | Description | Default |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://transio:transio_dev_password@localhost:5434/transio` |
| `API_PORT` / `PORT` | API server port | `3001` |
| `API_HOST` | API server host | `0.0.0.0` |
| `CORS_ORIGIN` | Allowed frontend origin | `http://localhost:5173` |
| `VITE_API_URL` | Frontend API base URL | `/api` |
| `R2_ACCOUNT_ID` | Cloudflare R2 account ID (optional in local dev) | — |
| `R2_ACCESS_KEY_ID` | Cloudflare R2 access key ID | — |
| `R2_SECRET_ACCESS_KEY` | Cloudflare R2 secret access key | — |
| `R2_BUCKET_NAME` | Cloudflare R2 bucket name | — |

---

## Scripts

Run from the repository root:

| Command | Description |
| --- | --- |
| `pnpm dev:api` | Start the Fastify API in watch mode |
| `pnpm dev:web` | Start the Vite dev server |
| `pnpm db:up` | Start local PostgreSQL via Docker Compose |
| `pnpm db:down` | Stop local PostgreSQL |
| `pnpm build` | Build all workspace packages |
| `pnpm typecheck` | Run TypeScript typechecking across all packages |
| `pnpm lint` | Run `oxlint` |
| `pnpm test` | Run Vitest suites across all packages |

---

## Architecture & Docs

- [Product Overview](PRODUCT.md) — Scope, limits, and product principles
- [Domain Glossary](GLOSSARY.md) — Core terminology (`Share`, `Share Token`, `Decryption Key`, `Share Link`, `Encrypted Blob`, `Encrypted Metadata`)
- Architecture Decision Records:
  - [ADR 0001: Client-side E2EE via URL Fragment](docs/adr/0001-client-side-e2ee-via-url-fragment.md)
  - [ADR 0002: Vite, Fastify & pnpm Monorepo](docs/adr/0002-vite-fastify-pnpm-monorepo.md)
  - [ADR 0003: R2 Presigned Uploads & Postgres](docs/adr/0003-r2-presigned-uploads-and-postgres.md)
