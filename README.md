# PoshanPass

Prototype for Winter Hacks that turns an authorised winter food distribution (closure notice + separate approval order) into a bilingual, Hindi-audio mobile pickup pass and a reconciled school report using synthetic data and AWS services (`ap-south-1`).

## Design documents

- [Architecture](arch.md)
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

Bundle the Lambdas before every `sam build` (SAM packages `build/lambda/` as-is):

```bash
npm run build:lambda
sam build --template-file infra/template.yaml
```

After `sam deploy`, create the three staff users in Cognito, then seed DynamoDB with each user's Cognito `sub`:

```bash
TABLE_NAME=poshanpass-dev COORDINATOR_SUB=<sub> APPROVER_SUB=<sub> OPERATOR_SUB=<sub> \
  npm --workspace=@poshanpass/api run seed:dynamo
```

Pages:
- `http://localhost:5173/` — Landing page
- `http://localhost:5173/staff` — Role choice and campaign list
- `http://localhost:5173/staff/notices/new` — Upload and check a closure notice
- `http://localhost:5173/staff/campaigns/:id` — Campaign review, publishing and report (`new` plans a campaign)
- `http://localhost:5173/staff/campaigns/:id/pickup` — Pickup counter
- `http://localhost:5173/pass` — Family pass (`/pass#<token>`)

Run the Playwright workflow and accessibility checks (serves the built app on port `4173`; install Chromium once if needed):

```bash
npx --workspace=@poshanpass/e2e playwright install chromium
npm run build
npm run test:e2e
```
