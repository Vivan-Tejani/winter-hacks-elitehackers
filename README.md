# PoshanPass

**Cold wave closes the school. The grain still gets home.**

PoshanPass turns an approved winter food distribution into a pickup pass that every family can read in Hindi or English, hear out loud, and use once.

**[Open the live app](https://d102vxlpvuvxwi.cloudfront.net)** · **[Try a sample pass](https://d102vxlpvuvxwi.cloudfront.net/pass/sample)** (no sign-in needed) · [Architecture](arch.md)

![PoshanPass landing page with a foggy sunrise over a village school and a sample Hindi pass](docs/screenshots/home.png)

## The problem

Every winter, cold waves and dense fog close schools across North India. When a school closes, the midday meal stops too. In January 2026, the Times of India [reported on children in Ludhiana](https://timesofindia.indiatimes.com/city/ludhiana/winter-school-holiday-extension-leaves-neediest-students-hungry/articleshow/126458017.cms) who lost their school meals when the winter holidays were extended.

Even when officials approve dry grain instead, the school still has to work out who gets how much, tell each family, and show where the grain went.

## How it works

1. **Upload.** The school uploads its closure notice. Amazon Textract suggests the dates and classes, and a person checks them. If the notice cannot be read, staff type the details in.
2. **Approve.** A district officer checks a separate approval order and signs off the plan.
3. **Share.** Each family gets a pass with the amount, place, time and a code. Amazon Polly reads it aloud in Hindi. Families without a phone get a printed slip.
4. **Collect.** The counter confirms each code once. The school downloads a report of what was collected.

| What a family sees | What the pickup counter sees |
|---|---|
| <img src="docs/screenshots/family-pass-hindi.png" width="280" alt="Family pass in Hindi showing 300 grams, the pickup code, time and place"> | <img src="docs/screenshots/pickup-counter.png" width="560" alt="Pickup station showing a checked code and 300 grams to hand over"> |

![A published campaign showing how many families have collected and how much grain is left](docs/screenshots/campaign.png)

## Built on AWS

```mermaid
flowchart LR
  staff["School and<br/>district staff"] --> cf["CloudFront + S3<br/>web app"]
  family["Family phone"] --> cf
  staff -->|"sign in"| cog["Cognito"]
  cf --> gw["API Gateway"]
  gw --> fn["Lambda<br/>staff and family APIs"]
  fn --> ddb[("DynamoDB<br/>campaigns, passes, pickups")]
  fn -->|"Hindi voice"| polly["Polly"]
  fn -->|"read notice"| tx["Textract"]
  tx -->|"job done"| q["SNS + SQS"] --> ocr["Lambda<br/>notice reader"] --> ddb
```

It runs serverless in Mumbai (`ap-south-1`) from one [AWS SAM template](infra/template.yaml). Every push to `main` is tested and deployed by [GitHub Actions](.github/workflows/deploy.yml). The [architecture page](arch.md) explains each choice.

**Status, 18 December 2026.** The app is live on AWS. Staff sign-in, approval, publishing, Hindi audio, one-time pickup and the report have been checked there. Automatic notice reading is built, but the AWS account is still waiting for Textract access, so staff type the details in on the live site for now.

The school, students, orders and policy figures are made up. No real family data is used.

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
- AWS CLI v2 and AWS SAM CLI (for infrastructure validation and deployment)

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
- `http://localhost:5173/pass/sample` — Sample family pass, no link needed

Run the Playwright workflow and accessibility checks (serves the built app on port `4173`; install Chromium once if needed):

```bash
npx --workspace=@poshanpass/e2e playwright install chromium
npm run build
npm run test:e2e
```
