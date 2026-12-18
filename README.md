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
- `http://localhost:5173/staff/follow-ups` — Coordinator follow-up queue and activity history
- `http://localhost:5173/staff/notifications` — Coordinator reminders or district totals
- `http://localhost:5173/staff/recoveries` — Recovery orders, approval, passes and receipts
- `http://localhost:5173/staff/notices/new` — Upload and check a closure notice
- `http://localhost:5173/staff/campaigns/:id` — Campaign review, publishing and report (`new` plans a campaign)
- `http://localhost:5173/staff/campaigns/:id/pickup` — Pickup counter
- `http://localhost:5173/pass` — Family pass (`/pass#<token>`)

### Foodgrain stock

On a campaign, the school coordinator can record a verified grain delivery against the pickup site. Use a distinct delivery reference for each shipment. Available stock is reserved when a campaign publishes or a recovery is approved. Insufficient unreserved stock blocks issuance without changing any approved quantities. Collection consumes the reservation. Closing or cancelling a campaign releases its uncollected allocation, and an approver can release an expired recovery reservation. Original collection counts stay separate from recoveries.

### Seed the recovery demo on AWS

The standard seed adds the synthetic school, staff, roster, and opening stock. To include the two closed demo campaigns with missed pickups, run this against a PoshanPass dev or demo stack using its CloudFormation outputs and three distinct Cognito user subs:

```bash
AWS_REGION=ap-south-1 TABLE_NAME=poshanpass-dev \
DOCUMENTS_BUCKET=<DocumentsBucketName> TOKEN_SECRET_ARN=<TokenSecretArn> \
COORDINATOR_SUB=<sub> APPROVER_SUB=<sub> OPERATOR_SUB=<sub> \
npm --workspace=@poshanpass/api run seed:dynamo -- --with-history
```

Use one seed process at a time. The command resumes matching synthetic campaigns and skips ones already closed. It writes genuine sample PDF objects and uses manual notice confirmation for this historical fixture. Test live Textract separately with a new upload. The in-app reminder inbox works on demand. The daily job stays disabled until the stack is deployed with `EnableReminderSchedule=true`.

### Try a missed pickup review

Sign in as Coordinator, choose **View students**, expand **BV-01** and select **Start follow-up**. Record a simulated contact attempt and the next check date in India. Choose **Complete review** and an outcome to move the student to **Reviewed**. The demo queue drops from three students to two. Collections stay at 120 of 124. A newly closed campaign with another missed pickup brings the student back to the queue.

Follow-up actions record staff work only. They do not send messages, issue passes or record handovers. Approvers see counts only. Local history survives a page reload and resets on API restart. The DynamoDB adapter uses the existing school partition. A fresh AWS seed may have no closed campaigns.

### Reminders and district monitoring

Open **Notifications** on Campaigns. Select **Open review** for a student. Each unstarted case is due on the first outstanding campaign's official closure date in India. Starting a review sets the initial check to today. Later actions supply the next check date. A new missed window reopens a reviewed case. Closing a review clears its active reminder and preserves prior activity.

The live inbox recalculates on refresh. The reminder job records a daily history at 8 am IST and skips identical retries. The local API also runs a check at startup. External delivery is a message preview only. Approvers see totals for their own school and any additional same-district school IDs explicitly listed in their staff assignment's `monitorSchoolIds`. This grants no student history, document or recovery access at those extra schools. Operators have no reminder access.

The SAM parameters `ReminderSchools` (comma-separated IDs, default `school-demo-01`), `EscalationDays` (3) and `UrgentDays` (7) configure the scheduled Lambda and dashboard. Use positive whole days with urgency above escalation. Urgent cases are included in the escalated count. Ensure the configured schools exist in the target stack. The prototype reads school history on demand. Test capacity before expanding to large districts.

### Try a separate recovery handover

1. As Coordinator, complete a review for BV-02. Under **Reviewed**, expand the student and request recovery for the 500 g missed window. Use the synthetic recovery order or upload a separate supporting document. Set the proposed hours in IST. The demo defaults to the current minute through one hour later.
2. Open **View recoveries**. Sign out and sign in as Approver, preview the order and check its scope, location, quantities and dates. Decline with a reason or confirm verification and approve. This is human verification in a synthetic prototype. A file upload alone does not authorise distribution.
3. Switch back to Coordinator and choose **Prepare family pass** and **Open family pass**. Treat the signed link as private. It uses the existing bilingual and audio flow. Keep the pass open for the demo.
4. As Operator, match the recovery reference at the assigned site. Check the code and student reference. Confirm only when the family is present and the grain is ready. Wait for a new receipt before releasing grain. If the connection fails, retry confirmation using the same form. Never repeat the physical handover for a replayed receipt.

Each student and original campaign pair can have one successful recovery. A declined or expired request needs a fresh approval. The original allocation determines the grain quantity. Recovery has its own receipt, separate totals and versioned audit trail. The original report, entitlement calculation and collection count stay unchanged. The prototype neither transfers money nor verifies external orders against a government system.

Run the Playwright workflow and accessibility checks (serves the built app on port `4173`; install Chromium once if needed):

```bash
npx --workspace=@poshanpass/e2e playwright install chromium
npm run build
npm run test:e2e
```
