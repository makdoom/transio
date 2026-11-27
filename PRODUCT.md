# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Everyday privacy-conscious individuals sending a file to a friend, colleague, or their own nearby device (such as phone-to-laptop) without creating an account or trusting a server with plaintext files or filenames.

## Product Purpose

Transio provides fast, anonymous, zero-knowledge encrypted file sharing. A sender selects a single file, encrypts both the file bytes and metadata locally in the browser, and distributes a **Share Link** or scannable QR code. A recipient opens the link, inspects the non-sensitive **Share** status and expiry, and explicitly triggers download and local decryption.

## Positioning

True zero-knowledge by default with zero account friction: the browser generates a 256-bit `AES-GCM` **Decryption Key** and keeps it exclusively in the URL `#fragment`, so the key—and therefore plaintext file contents, filenames, and MIME types—never reaches the server or third-party QR services.

## Operating Context

- **Sender flow:** Visit home page with no login, select or drop a single file (up to 100 MB), encrypt locally, upload the **Encrypted Blob** directly to Cloudflare R2 via presigned `PUT`, and copy the **Share Link** or scan the client-generated QR code.
- **Recipient flow:** Open the **Share Link** on desktop or mobile; view encrypted size and remaining time before expiry without triggering an automatic fetch (preventing chat link-preview bots from downloading); click an explicit **Download & Decrypt** action to fetch, decrypt, and save the original file.
- **Lifecycle:** Every **Share** expires automatically after 24 hours; abandoned `pending` uploads are never served as active Shares and are cleaned up via object storage lifecycle rules.

## Capabilities and Constraints

- **Domain terminology (`GLOSSARY.md`):** Use **Share**, **Share Token**, **Decryption Key**, **Share Link**, **Encrypted Blob**, and **Encrypted Metadata** consistently; avoid overloaded terms like *upload*, *ID*, *password*, *download URL*, or *file info*.
- **Size & duration limits:** Single file per **Share**, > 0 bytes and ≤ 100 MB (plus encryption overhead); fixed 24-hour expiry.
- **Cryptographic boundary:** Web Crypto `AES-GCM` (256-bit **Decryption Key**, 96-bit IVs) for both **Encrypted Blob** and **Encrypted Metadata** (`{ filename, mimeType }`); QR codes generated client-side from the full **Share Link**.
- **Explicitly out of scope for Feature 1:** User accounts / "My Shares" dashboard, multi-file bundles, chunked > 100 MB streaming, password/PIN protection, custom expiry, burn-after-reading, rate limiting/CAPTCHA, and server-side previews or virus scanning.

## Brand Commitments

- **Name:** Transio
- **Voice:** Direct, trustworthy, and plain-spoken—prioritizing clarity over hype and avoiding unexplained cryptographic jargon.

## Evidence on Hand

- Domain glossary: `GLOSSARY.md`
- Feature specification & user stories: `.scratch/encrypted-file-share/spec.md`
- Architecture Decision Records: `docs/adr/0001-client-side-e2ee-via-url-fragment.md`, `docs/adr/0002-vite-fastify-pnpm-monorepo.md`, `docs/adr/0003-r2-presigned-uploads-and-postgres.md`
- No external testimonials, benchmarks, or press assets exist; future work must not fabricate them.

## Product Principles

1. **Zero-knowledge is non-negotiable:** The **Decryption Key** and plaintext metadata never leave the client or touch server logs, APIs, or external QR generators.
2. **Zero-friction start:** Senders and recipients complete their job immediately with no account, login, or setup wall.
3. **Explicit recipient control:** Opening a **Share Link** previews non-sensitive state and expiry; fetching and decrypting only happens on explicit user action.
4. **Honest guardrails:** Enforce limits (0-byte, > 100 MB, missing/corrupt `#fragment`, expired or incomplete **Share**) clearly before wasted effort or confusion.
5. **Plain-spoken trust:** Communicate privacy guarantees and error states in clear, human language rather than opaque security jargon.
