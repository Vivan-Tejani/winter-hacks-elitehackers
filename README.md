# PoshanPass

Prototype for Winter Hacks that turns an authorised winter food distribution (closure notice + separate approval order) into a bilingual, Hindi-audio mobile pickup pass and a reconciled school report using synthetic data and AWS services (`ap-south-1`).

## Design documents

- [Product Requirements (PRD)](POSHANPASS-PRD.md)
- [Build and Operations Guide](POSHANPASS-BUILD-GUIDE.md)
- [Shared Changelog](CHANGELOG.md)

## Repository structure

- `apps/web/` — React + TypeScript + Vite SPA (staff workspace and `/pass` mobile view)
- `packages/domain/` — Shared Zod schemas, policy rules, and state contracts
- `services/api/` — AWS Lambda HTTP handlers and AWS SDK v3 adapters
- `services/ocr/` — Asynchronous Amazon Textract SQS completion handler
- `infra/` — AWS SAM template (`infra/template.yaml`)
- `fixtures/` — Fictional source documents, scoped users, and synthetic roster
- `tests/e2e/` — Playwright end-to-end verification
- `docs/` — Documentation notes

## Prerequisites

- Node.js 24 (`.nvmrc` / `.node-version` set to `24`) and npm
- AWS CLI v2 and AWS SAM CLI (for infrastructure validation and deployment in later phases)

## Install and run

```bash
npm ci
npm run typecheck
npm test
npm run build
```

Run the local API and web development server locally (two terminals):

```bash
npm --workspace=@poshanpass/api run dev
npm run dev
```

Seed synthetic fixtures into a deployed DynamoDB table (Phase 3+ after `sam deploy`):

```bash
TABLE_NAME=poshanpass-dev npm --workspace=@poshanpass/api run seed:dynamo
```

Available Phase 1 route shells:
- `http://localhost:5173/` — Entry shell
- `http://localhost:5173/staff` — Staff workspace shell
- `http://localhost:5173/staff/notices/new` — Closure notice upload shell
- `http://localhost:5173/staff/campaigns/:id` — Campaign detail shell
- `http://localhost:5173/staff/campaigns/:id/pickup` — Pickup station shell
- `http://localhost:5173/pass` — Family pass shell (supports `/pass#<token>`)

Run Playwright route-shell checks (builds/serves preview on port `4173`; install Chromium once if needed):

```bash
npx --workspace=@poshanpass/e2e playwright install chromium
npm run build
npm run test:e2e
```
