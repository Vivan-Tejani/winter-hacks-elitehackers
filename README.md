# PoshanPass

**Cold wave closes the school. The grain still gets home.**

PoshanPass turns an approved winter food distribution into a pickup pass that every family can read in Hindi or English, hear out loud, and use once.

**[Open the live app](https://d102vxlpvuvxwi.cloudfront.net)** · **[Try a sample pass](https://d102vxlpvuvxwi.cloudfront.net/pass/sample)** (no sign-in needed) · [Architecture](arch.md)

**[Watch the 2-minute demo](https://youtu.be/1IZOn4U26Is)**

![PoshanPass landing page with a foggy sunrise over a village school and a sample Hindi pass](docs/screenshots/home.png)

## The problem

India's free school meal reaches [about 11.8 crore children](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/sep/doc2025918640501.pdf). Every winter, cold waves and dense fog close schools across North India, and the meal stops with them. On 19 December 2026, during this hackathon, Lakhimpur Kheri in Uttar Pradesh [closed Classes 1 to 8](https://sundayguardianlive.com/trending/school-holiday-today-december-19-2026-are-schools-closed-in-delhi-up-bihar-and-other-states-check-state-wise-updates-338093/) because of severe cold and dense fog. In January 2026, the Times of India [reported on children in Ludhiana](https://timesofindia.indiatimes.com/city/ludhiana/winter-school-holiday-extension-leaves-neediest-students-hungry/articleshow/126458017.cms) who lost their school meals when the winter holidays were extended.

The [Mid-Day Meal Rules, 2015](https://wbxpress.com/mid-day-meal-rules-2015/) say that when a meal is missed on a school day, each child is owed the grain and the cooking money instead. They do not mention weather closures, so an official has to order the grain. Then the school has to work out who gets how much, tell each family, and show where the grain went. PoshanPass does that part.

## How it works

1. **Upload.** The school uploads its closure notice. Amazon Textract suggests the dates and classes, and a person checks them. If Textract is unavailable, Amazon Bedrock reads the notice instead. Staff can always type the details in.
2. **Approve.** A district officer checks a separate approval order and signs off the plan.
3. **Share.** Passes go out only when the school has enough grain recorded. Each family gets a pass with the amount, place, time and a code. Amazon Polly reads it aloud in Hindi. Families without a phone get a printed slip.
4. **Collect.** The counter confirms each code once. The school downloads a report of what was collected, and can follow up with families who missed the pickup.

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
  fn -->|"if Textract is unavailable"| br["Bedrock<br/>Nova Lite"]
  tx -->|"job done"| q["SNS + SQS"] --> ocr["Lambda<br/>notice reader"] --> ddb
```

It runs serverless in Mumbai (`ap-south-1`) from one [AWS SAM template](infra/template.yaml). Every push to `main` is tested and deployed by [GitHub Actions](.github/workflows/deploy.yml). The [architecture page](arch.md) explains each choice.

**Status, 19 December 2026.** The app is live on AWS. Staff sign-in, approval, publishing, Hindi audio, one-time pickup and the report have been checked there. Textract is built in, but the AWS account is still waiting for access to it. Until then, Amazon Bedrock reads notices on the live site. It was checked there with a photo-style image of an English notice.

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
- `http://localhost:5173/staff/follow-ups` — Coordinator follow-up queue and activity history
- `http://localhost:5173/staff/notifications` — Coordinator reminders or district totals
- `http://localhost:5173/staff/recoveries` — Recovery orders, approval, passes and receipts
- `http://localhost:5173/staff/notices/new` — Upload and check a closure notice
- `http://localhost:5173/staff/campaigns/:id` — Campaign review, publishing and report (`new` plans a campaign)
- `http://localhost:5173/staff/campaigns/:id/pickup` — Pickup counter
- `http://localhost:5173/pass` — Family pass (`/pass#<token>`)
- `http://localhost:5173/pass/sample` — Sample family pass, no link needed

### SMS receipts

After a successful regular or recovery handover, the coordinator can open **Notifications → SMS receipts**. The latest 50 entries show quantity, collection time in IST, site and receipt reference in the guardian’s preferred language. Codes, pass links and names are omitted. There is no reply workflow. Pass sharing and the missed-pickup reminder inbox are unchanged.

**Try locally.** Start the local API and web app as above. The demo starts with a fictional Hindi recipient per student and no historical SMS. Use **Guardian contacts** to set English or Hindi for a student using a test number, or remove the contact. Redeem a pass as the operator. Switch back to Coordinator, open **SMS receipts** and expand **View SMS**. The simulator never contacts a provider. Local data resets on API restart. The public sample pass cannot trigger a message.

**Enable AWS only after provisioning.** The default stack leaves SMS off. The existing deployment uses the SAM template. Supply the following CloudFormation parameters together for an authorised live rollout in Mumbai. Keep the existing deployment parameters too.

| Parameter | Value |
|---|---|
| `EnableReceiptSms` | `true` to create the worker, minute schedule, configuration set and dedicated SNS delivery topic |
| `SmsContactSecretArn` | ARN of a separate Secrets Manager secret containing a high-entropy random string. Keep it stable. Changing it requires re-encrypting or re-entering contacts. |
| `SmsSenderId`, `SmsEntityId` | Approved Indian sender ID and principal entity ID |
| `SmsTemplateEn`, `SmsTemplateHi` | Registered DLT template IDs matching [smsBody](services/api/src/sms/receipts.ts) exactly, including punctuation, spaces and variable fields |

Confirm [India sender registration](https://docs.aws.amazon.com/sms-voice/latest/userguide/registrations-sms-senderid-india.html), [template matching](https://docs.aws.amazon.com/sms-voice/latest/userguide/registrations-sms-senderid-india-specify-ids.html), account sending access, authorised destinations and spend limits before enabling. Use a consented test number first. Check a regular receipt and a recovery receipt in both languages. SMS segments can be billed individually. For AWS, coordinators explicitly enrol opted-in guardians. Demo seeding never adds actual contacts or sends historical messages. Remove a contact to stop future receipts. The phone is encrypted with AES-256-GCM and shown masked. Register changes through a trusted coordinator only. The system records the coordinator’s consent attestation and does not verify number ownership.

**Delivery behaviour.** The redemption transaction includes a job under `SMS#schoolId` only when enabled. Unavailable, removed or changed contacts are skipped. Each minute the worker claims up to 20 due jobs using a conditional version write. Throttling retries after one and five minutes, up to three send attempts. Unsent receipts expire after 24 hours. A provider timeout or interrupted send becomes unknown to avoid duplicate texts. AWS acceptance, carrier acceptance and delivery are distinct. [Final delivery events](https://docs.aws.amazon.com/sms-voice/latest/userguide/configuration-sets-event-format.html) can arrive late. Unconfirmed acceptance becomes unknown after 73 hours. No delivery status changes stock, collection or the original receipt.

SMS jobs have a 30-day DynamoDB cleanup TTL. Contact records remain until removed. The dedicated SNS topic may carry destination numbers. Restrict subscribers, avoid logging payloads and monitor worker errors. To stop AWS sending set `EnableReceiptSms=false` and redeploy. Disabling removes the delivery event resources and pauses the queue. Unexpired queued jobs can run if re-enabled. Remove contacts before disabling if the intention is permanent withdrawal.

### Foodgrain stock

On a campaign, the school coordinator can record a verified grain delivery against the pickup site. Use a distinct delivery reference for each shipment. Available stock is reserved when a campaign publishes or a recovery is approved. Insufficient unreserved stock blocks issuance without changing any approved quantities. Collection consumes the reservation. Closing or cancelling a campaign releases its uncollected allocation, and an approver can release an expired recovery reservation. Original collection counts stay separate from recoveries.

Set the staffed pickup hours in IST when planning a campaign. After attaching the sample district order, choose **Use a demo window open now** to run a walkthrough without waiting for the pickup to open.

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

1. As Coordinator, complete a review for BV-02. Under **Reviewed**, expand the student and request recovery for the 500 g missed window. Use the synthetic recovery order or upload a separate supporting document. Set the proposed hours in IST, or choose **Use a demo window open now** with the sample order.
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
