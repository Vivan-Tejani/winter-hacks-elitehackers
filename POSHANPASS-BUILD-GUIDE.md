# PoshanPass — Build and operations guide

**Version 1.0 · 17 December 2026 · Design specification**

Start with the [product requirements](POSHANPASS-PRD.md). This guide defines how to implement them from an empty repository. Record departures from the design in the [shared changelog](CHANGELOG.md).

## 1. Architecture and stack

Use a serverless application in AWS Mumbai (`ap-south-1`). A single TypeScript repository keeps contracts and validation shared across the browser and Lambda. A static React/Vite site serves the staff workspace and mobile pass. API Gateway is the only public application API. DynamoDB supports the access patterns and makes publication and pickup atomic. The only background workflow is document recognition. At the stated demo scale, transactional publication is simpler to operate than a batch worker that has to hide partial results.

| Layer | Technology and responsibility |
|---|---|
| Web | React, TypeScript, Vite, React Router, CSS modules and shared CSS tokens. Use semantic HTML, responsive layouts, local text dictionaries for Hindi and English, and the built-in audio element. |
| Authentication | Cognito User Pool and Managed Login with Authorization Code + PKCE. Staff accounts are provisioned by the demo owner. No public staff sign-up. |
| HTTP API | API Gateway HTTP API with JWT authorisation and a scoped staff access token. Use Node.js 24 Lambda, AWS SDK v3, Zod validation, and a shared error contract. |
| Records and transactions | DynamoDB on-demand, one table per environment. Use primary-key lookups and queries. Use transactions for approval reservations, publication, cancellation, and pickup. |
| Documents and audio | Private, versioned S3 for uploads and private S3 for generated previews. Textract asynchronous text detection sends its completion event through SNS and SQS to an OCR-results Lambda. Polly creates Hindi MP3s on demand. |
| Hosting and delivery | Private web bucket behind CloudFront with Origin Access Control. Previewed message delivery is an app screen. Its code receives a ready-made pass and message and returns a preview. |
| Infrastructure and checks | AWS SAM and CloudFormation, npm workspaces, Vitest for domain and contract checks, Playwright for deployed workflow and mobile checks, CloudWatch for logs and alarms. |

[Node.js Lambda runtimes](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html) · [Vite prerequisites](https://vite.dev/guide/) · [SAM deployment](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/using-sam-cli-deploy.html)

```mermaid
flowchart LR
  Staff[Staff browser] --> Login[Cognito login]
  Staff --> Edge[CloudFront web app]
  Family[Family browser] --> Edge
  Staff --> API[API Gateway]
  Family --> API
  API --> Svc[Staff and family Lambda handlers]
  Svc --> DB[(DynamoDB)]
  Staff -->|Short-lived upload| Docs[(Private S3 documents)]
  Svc -->|Start OCR| Textract[Amazon Textract]
  Textract --> SNS[SNS]
  SNS --> Queue[SQS plus dead-letter queue]
  Queue --> OCR[OCR results Lambda]
  OCR --> Textract
  OCR --> DB
  Svc --> Polly[Amazon Polly]
  Svc --> Media[(Private S3 audio cache)]
  Family -->|Short-lived audio URL| Media
```

### Repository structure

```text
apps/web/             React pages, staff login, family pass and localised copy
packages/domain/      Pure policy calculations, state rules and schemas
services/api/         Staff and family route handlers, DynamoDB and AWS adapters
services/ocr/         Asynchronous Textract completion handler and field extraction
infra/                SAM template, environment parameters and deploy scripts
fixtures/             Fictional source documents, scoped users and synthetic roster
tests/e2e/            Staff-to-family-to-pickup verification
docs/                 PRD, build guide, source notes and decision history
CHANGELOG.md          Shared project history
```

Use `strict` TypeScript, one lockfile, shared Zod schemas for input/output, and a single business-rule implementation in the domain package. Deploy staff HTTP, public family HTTP, and OCR handlers with separate IAM roles. Give each role access to its own operations instead of a broad account-wide policy.

## 2. Data model and state

Use UUIDs for school, notice, campaign, and policy identifiers. Record dates as ISO local calendar strings in `Asia/Kolkata` and events or time windows as UTC timestamps. Validate date values on the server. Never infer school working days by excluding only weekends. Quantities are integer grams and allowances are integer paise.

| Record | Partition key / sort key | Important fields and access |
|---|---|---|
| Staff assignment | `STAFF#<cognitoSub>` / `PROFILE` | Role, permitted district and school, assigned pickup location if operator, active flag. Read from the API for each staff request. |
| School | `SCHOOL#<schoolId>` / `PROFILE` | District ID, enrolment type, display name and pickup-site fixtures. Use an index on district ID if listing schools is later required. |
| Roster entry | `SCHOOL#<schoolId>` / `STUDENT#<id>` | Synthetic student reference, grade or `BAL_VATIKA`, active enrolment. Read the selected school roster when building or reviewing a draft. |
| Notice and file | `SCHOOL#<schoolId>` / `NOTICE#<id>` or `FILE#<id>` | Upload purpose, S3 object key and immutable version, confirmed and extracted fields, OCR attempt and job ID. Use file records for both closure and approval sources. |
| Policy | `POLICY#<jurisdiction>` / `VERSION#<id>` | Source reference, effective range, permitted school types and grades, rates, material-cost type, and demo flag. Versions are immutable once used. |
| Campaign | `CAMPAIGN#<id>` / `META` | School/district, state, version, source IDs, approval evidence, covered dates and grades, pickup details, frozen student allocations and aggregates. An index on school ID and creation date supports staff listing. |
| Pass | `CAMPAIGN#<id>` / `PASS#<codeDigest>` | Opaque student reference, approved amounts, issuance state, code-derivation counter, optional receipt details. Query by sort-key prefix for previews and reports. |
| Pickup idempotency and audit | `CAMPAIGN#<id>` / `REQUEST#<uuid>` or `AUDIT#<time>#<id>` | Request fingerprint and receipt for successful pickup retries, or action, actor, version, and timestamp for audit. No raw codes or tokens. |
| School-date reservation | `SCHOOL#<schoolId>` / `DAY#<date>` | Campaign that owns the date. Claimed at approval. Survives completed campaigns and any cancellation after collection. |
| Operator rate limit | `STAFF#<cognitoSub>` / `RATE#<UTCMinute>` | Short-lived counter for code lookup and redemption attempts. DynamoDB TTL cleans old buckets. |

Persist only bounded fields in the campaign snapshot. Limit to 80 students and 14 dates and measure the serialized snapshot before approval. Reject an oversized snapshot before writing it. Save the rule version, each approved working date, the underlying roster reference, and the calculated amounts. The approved snapshot drives every pass.

**Campaign states**

```text
DRAFT -> IN_REVIEW -> APPROVED -> PUBLISHED -> CLOSED
             |          |          |
             v          +----------+-------> CANCELLED
           DRAFT
```

- Only the coordinator for the school creates, edits, and submits its draft. Submission locks the reviewed fields and snapshots the eligible roster, covered dates, and calculations. The UI shows a version number internally and passes it on state-changing requests.
- The district approver can return or approve the submitted version, with a different identity from the coordinator who submitted it. Approval requires a separate verified source and the exact set of school dates. Condition all date reservations on absence. If any overlap exists, fail the transaction and show the conflicting dates.
- The coordinator publishes the approved snapshot. The approver can cancel an approval or a published campaign, with a reason. Preserve all existing pickups. Release covered dates only if cancellation and a zero collected count can be committed together. After any pickup, the dates remain reserved and a corrected distribution requires an incident decision outside v1.
- An approver closes the campaign after the pickup window ends. Window enforcement applies even if nobody clicks **Close**. A family’s status is derived from the pass, campaign, and current time. Keep a collected receipt visible to the family until its link expires, including after closure or cancellation.
- Terminal states make previous records available to authorised staff. There is no hard delete in app flows. Demo reset creates fresh campaign IDs rather than rewriting a prior audit history.

### Rule inputs and example

Compute the intersection of the verified closure coverage, approved coverage, configured school eligibility, and snapshot roster. The coordinator chooses each working date explicitly and the approver confirms the selection. Require one policy version covering all selected dates in v1. A proposed date outside the verified closure or the policy effective range blocks submission.

```text
grainGrams = count(approvedWorkingDates) × policyRate.gramsPerDay
materialCostPaise = count(approvedWorkingDates) × policyRate.paisePerDay
```

Use `null` for an amount absent from the approval. Keep Bal Vatika, primary, and upper-primary labels distinct even when rates match. Keep grain, cost, and food pickup status in separate fields. Validate grades and rates against the policy schema before seeding and again before approval. Do not derive any payment state from a pickup receipt.

## 3. API and processing

Prefix routes with `/v1`. Return JSON except for file uploads, audio delivery, and CSV reports. Define a shared error envelope with `code`, readable `message`, `requestId`, and optional field issues. Use `400` for malformed payloads, `401/403` for missing or inadequate staff authority, `404` for a missing or inaccessible resource, `409` for state, stale-version or redemption conflicts, and `429` for throttling. Public family credentials return a generic unavailable response if invalid or expired. On staff routes, authenticate first and scope resource lookup against the staff assignment. Use API Gateway’s JWT authoriser with a staff API scope, and verify server-side role and assignment for each action. Use Cognito `sub` for audit identity. [Cognito authorisation endpoint](https://docs.aws.amazon.com/cognito/latest/developerguide/authorization-endpoint.html) · [API Gateway JWT authorisation](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html)

| Method and route | Main payload or response |
|---|---|
| `GET /me`, `GET /schools/{id}/campaigns` | Own staff role and scopes. Scoped campaign list with a cursor. |
| `POST /files`, `POST /files/{id}/complete`, `GET /files/{id}` | Create a scoped closure or approval upload. Return short-lived POST fields. Validate and pin the uploaded version. Return source metadata and a fresh preview URL only to authorised staff. |
| `POST /notices`, `GET /notices/{id}`, `PATCH /notices/{id}` | Start a notice against a validated file and return `202` during extraction. Read job state and suggestions. Save confirmed fields and the coordinator’s verification action. |
| `POST /campaigns`, `GET /campaigns/{id}`, `PATCH /campaigns/{id}` | Associate a verified notice, draft approved-date candidates, grade selection, policy, separate approval document/reference, and pickup details. Return preview totals and `version`. |
| `POST /campaigns/{id}/actions/{action}` | `submit`, `return`, `approve`, `publish`, `cancel`, `close`. Supply `expectedVersion` and a reason for return or cancellation. A publish retry for the same approved snapshot returns the already published result. |
| `GET /campaigns/{id}/passes` | Scoped, paginated delivery previews for a published campaign. Only its school coordinator may call this credential-bearing endpoint. |
| `POST /family/pass`, `POST /family/audio` | Accept the pass token in the JSON body. Return a minimal pickup view or a short-lived audio URL. Use `Cache-Control: no-store`. |
| `POST /campaigns/{id}/pickup/lookup`, `POST /campaigns/{id}/pickup/redeem` | Accept a printable code for lookup. Confirm redemption with code and client-generated `Idempotency-Key`. Return controlled states and either a receipt or a conflict. |
| `GET /campaigns/{id}/report?format=json\|csv` | Authorised report of campaign totals and pass rows. CSV contains synthetic references, quantities, and statuses without credentials. Quote fields and escape spreadsheet formulas. |

**Example contracts.** In this fictional campaign, the approved three-day allocation for one primary pupil is 300 g. The IDs, dates, code, and amounts below illustrate the shape of the API. Production requests use generated identifiers and a fresh idempotency key.

```json
{
  "status": "OPEN",
  "grainGrams": 300,
  "pickupSite": { "label": "Demo School Hall", "instructions": "Use the main entrance." },
  "pickupWindow": {
    "startsAt": "2026-12-19T03:30:00Z",
    "endsAt": "2026-12-19T07:30:00Z",
    "timezone": "Asia/Kolkata"
  },
  "pickupCode": "0123456789"
}
```

Return this view from `POST /family/pass` for an open pass. Expose human-readable details and a pickup code only while the pass is upcoming or open. A collected pass instead returns a receipt summary. Use the same mobile component to display each state. For pickup, send `{"code":"0123456789"}` and the idempotency header. A successful response carries `receiptId`, `collectedAt`, and `grainGrams`. A new attempt on a collected pass returns `409 ALREADY_COLLECTED`. A replay with the original key and matching operator and pass returns the original receipt with `200`.

### A. Upload and verify a notice

1. Use a presigned S3 POST to a generated key with an expiration and a 10 MB size ceiling. Accept PDF, JPEG, and PNG. The completion endpoint checks object length, magic bytes, expected file purpose, and file health. Use a PDF parser to reject password-protected PDFs and more than 10 pages. Pin the immutable S3 version for both review and OCR. The bucket blocks public access.
2. Save an OCR attempt and a stable attempt token before calling `StartDocumentTextDetection`. Use the pinned bucket, key, and version. Set `ClientRequestToken` from the same attempt ID and use `JobTag` to carry its opaque reference. Retry the same attempt with the same parameters. A deliberate retry after a terminal failure creates a new attempt. Supported languages depend on the Textract API. Use raw line detection for English or Hindi. [Textract languages by operation](https://docs.aws.amazon.com/textract/latest/dg/supported-languages.html) · [Async Textract workflow](https://docs.aws.amazon.com/textract/latest/dg/api-async.html)
3. Route SNS completion notices through SQS. Read each completion, resolve the attempt, fetch all result pages via `NextToken`, and condition the update on the current attempt. A callback can resolve by `JobTag` if it arrives before the starter saves the job ID. Process duplicate notifications idempotently. Configure retry and dead-letter handling. Record failures without logging document text.
4. Normalise spacing and Devanagari digits. Suggest issuer, order reference, explicit dates, and class coverage with the supporting text excerpt. Parse unambiguous numeric dates and written dates from normalised English/Hindi text. Leave ambiguous date formats, unsupported scripts, and “until further notice” for manual entry. Never allow a success status or late callback to overwrite an already confirmed notice. The staff UI polls its own notice endpoint with backoff and always offers manual review.
5. Approval documents use the same scoped upload and review mechanism. Their content and authority are checked by the approver. No OCR result can grant authority.

### B. Publish and open family passes

1. Sort the frozen roster by synthetic student ID and generate a candidate 10-digit code for every student with HMAC over a versioned input of campaign ID, student ID, and an initial counter. Use domain separation for derivation, lookup, and family signatures. Resolve intra-campaign collisions deterministically by incrementing the counter. Store the resulting keyed lookup as the pass key, with the counter needed to reconstruct the display code. Keep the secret in AWS Secrets Manager and cache it only in Lambda memory. No family credential is persisted in plaintext.
2. Use one DynamoDB `TransactWriteItems` call to create up to 80 passes, write an audit item, and conditionally move the approved campaign to `PUBLISHED` with issued counts. Keep the snapshot comfortably under DynamoDB’s item limit and the transaction under its size and operation limits. A failed write publishes nothing. If the response is lost or a concurrent publish wins, re-read the campaign consistently and return the published result if it matches the requested snapshot. [DynamoDB transactions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis.html) · [DynamoDB constraints](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Constraints.html)
3. The coordinator’s preview contains a family link in the form `/pass#<token>`. Use a versioned signed capability containing opaque campaign and pass lookup IDs and an expiry. Verify signature before database lookup using constant-time comparison, then validate campaign and pass status. Set expiry seven days after the pickup window ends. Send the token from the browser in the API body. In the pass route use no referrer, no analytics, and no plaintext credential logs. Build the staff preview response on demand. The report is a separate credential-free response.
4. Compose Hindi audio from the approved display text, including amount, location, local date and hours, and code digits as Hindi words. Call Polly `SynthesizeSpeech` using `hi-IN`, Kajal Neural, and MP3 in Mumbai. Store generated audio in private S3 by a hash of the template version, voice, and final text. Return a short-lived signed URL only after revalidating the family token. Provide a **Retry audio** action and preserve the Hindi text when synthesis or playback fails. Aditi Standard (`Aditi`) is an explicit environment-level fallback if the deployed Kajal smoke test fails. Avoid switching engines mid-utterance. [Polly available voices](https://docs.aws.amazon.com/polly/latest/dg/available-voices.html) · [Polly Neural regions](https://docs.aws.amazon.com/polly/latest/dg/neural-voices.html)

### C. Confirm pickup and reconcile

1. Operator sign-in resolves role, school, and pickup site. Enter a code in the selected campaign. Normalise whitespace/hyphens and validate precisely ten digits. Compute the keyed lookup and read the pass consistently. A short-lived 30-attempt-per-minute counter per operator and API Gateway route throttling bound attempts. Scope errors and responses so a staff account cannot look up codes across schools.
2. The UI presents the approved quantity and a confirmation button. Generate one UUID idempotency key per deliberate confirmation and retain it in the same pending operation across a timeout. Do not display a successful handover until the API replies with a committed receipt.
3. On confirmation use one transaction to conditionally change the pass from `ISSUED` to `COLLECTED`, conditionally update the campaign totals if still published and inside the window, and insert both the receipt/idempotency record and the audit record. Use the server’s clock. Bind idempotency to operator and pass lookup, and only return a stored receipt when it matches that request. On a transaction conflict re-read the receipt and the pass before classifying it. Only one new request wins.
4. Build the report from strongly consistent reads of the campaign and its pass partition. Re-read the campaign version/counter after the pass query and retry the report if a concurrent redemption or state change would produce a mixed snapshot. Show issued, collected, and uncollected totals with status detail. Only the foodgrain total changes when a pickup is recorded. [DynamoDB transaction read behaviour](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis.html)

## 4. Frontend implementation

| Route | Layout and actions |
|---|---|
| `/staff` | Redirect unauthenticated staff through Cognito. Show scoped campaign cards sorted by most recent. Include status, school, last change, and the action available to the signed-in role. |
| `/staff/notices/new` | Upload with file constraints, source preview, extraction status, and editable field review. Keep uploaded files in the API-backed flow so retrying extraction does not require re-uploading. |
| `/staff/campaigns/:id` | Show the current step and actions for draft, review, publication, and reconciliation. On draft, show explicit dates, class filters, per-band totals and exceptions. On review, present the two source records, policy version, roster counts, quantity and costs, and approved pickup window. |
| `/staff/campaigns/:id/pickup` | Show campaign, pickup site, status, code box, found quantity, and confirmation action. Keep the pending request key in session storage until resolved. When the browser reconnects, offer to retry the pending confirmation with that key. |
| `/pass` | Read the fragment and fetch the pass. Show title/status, what to collect, location, local dates and hours, digits grouped for readability, and Hindi playback. Offer Hindi and English text. The status view works on a phone and after the campaign ends. No third-party scripts or staff authentication redirects on this route. |

Add useful blank, loading, unauthorised, stale version, expired, and service error states. Put validation beside the relevant field and the action near the error summary. Use semantic headings, labelled controls, visible focus, and live status announcements for extraction, publication, and pickup results. Test at 360 px, with keyboard-only navigation, and at enlarged text settings. Use a font stack containing an appropriate Devanagari font. Keep dates explicit, such as “21 January 2026, 9:00 am–1:00 pm IST.” Use a fixture pickup window relative to deployment time during integration testing so staff can actually redeem. The closure dates in the fictional source fixture can be historical.

## 5. Build from scratch

| Phase | Build work | Exit check |
|---|---|---|
| 1. Baseline | Initialise a Git repository, npm workspaces, TypeScript, React with Vite, Vitest, Playwright, AWS SDK v3, and SAM. Set Node 24 in local tooling and Lambda. Commit the lockfile. Add the three design documents and a short README with install and run steps. Assign named owners to product, AWS, and demo verification in the changelog. | A clean checkout installs with `npm ci`, type-checks, and renders the staff and family route shells. |
| 2. Rules and fixtures | Define schemas, state transitions, date intersection, pass calculation, scoped permissions, and error names. Seed the fictional school, eight synthetic roster entries spanning Bal Vatika through VIII and an excluded grade, a closure notice, an approved distribution order, and a versioned policy with source annotations. | Unit checks cover the 300 g/450 g example, mixed working dates, optional costs, unapproved grades, eligibility, and staleness. |
| 3. Infrastructure and identity | Provision API Gateway, Cognito, on-demand DynamoDB, private versioned document storage, private audio/web buckets, CloudFront, secrets, logs, and basic alarms. Define per-environment configuration. Set Cognito callback/logout URLs and API CORS to exact origins. Seed three separate synthetic staff accounts and scoped role assignments. | Each role can sign in to its scoped screen. An unrelated role or scope fails at the API even if it bypasses the UI. |
| 4. Staff workflow and OCR | Add upload and completion APIs, the Textract starter, result events and worker, script-specific suggestions, and the manual path. Implement closure review, campaign draft and review screens, exact version approval, and day reservations. | A real uploaded English/Hindi fixture yields suggestions. A Gurmukhi or unreadable fixture completes via manual review. Missing authority, duplicate coverage, or a stale version blocks approval. |
| 5. Publish and family | Add atomic pass issuance, delivery preview, family token verification, Hindi text templates, audio generation, and the phone layout. Connect status and examples to approved values. | Repeated publish produces one set of passes. A genuine mobile pass opens without an account, and Hindi audio states the approved details. |
| 6. Pickup and reports | Add school/site-bound operator lookup, receipt transaction, idempotent retry, cancellation/close transitions, counts, and CSV. | A simultaneous duplicate yields one receipt. A network retry yields the same receipt. Dashboard and CSV reconcile against the same approved allocation. |
| 7. Integration and submission | Run two full seeded scenarios on the deployed stack. Review logs, permissions, mobile/audio checks, and failures. Record the video using real AWS calls and synthetic inputs. Tag the demo commit and update the changelog with test evidence and limitations. | A teammate can follow the README on a clean checkout. Submission links open signed out. |

### Deployment order and commands

1. Install Node.js 24, AWS CLI v2, and AWS SAM CLI. Configure a named team AWS profile with deployment access and verify it with `aws sts get-caller-identity --profile poshanpass-dev`. Configure separate `dev` and `demo` stacks with distinct buckets, secrets, table names, and Cognito clients. The README should show required tools and current environment outputs without credentials.
2. Run `npm ci`, type checks, and tests. From the repository root run `sam validate --lint --template-file infra/template.yaml` and `sam build --template-file infra/template.yaml`. Run `sam deploy --guided --stack-name poshanpass-dev --region ap-south-1 --profile poshanpass-dev`. Create the separate demo stack from the same template and an explicit demo environment. Keep account IDs and environment values that belong to a private deployment in local configuration or deployment parameters.
3. Read CloudFormation outputs for the API origin, staff login endpoints and client ID, CloudFront URL, and web bucket. Complete configuration for exact login redirect and CORS origins. Set local callbacks only in the dev stack. Build the SPA with these public values and sync the compiled assets to its private web bucket. Set long immutable caching on hashed assets and short/no-cache for the HTML shell. Rewrite recognised app routes to the shell at CloudFront and keep API calls on the separate API origin. Invalidate the shell after an update. [AWS SAM deploy guide](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/using-sam-cli-deploy.html) · [CloudFront private S3 access](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html)
4. Create the server token secret through Secrets Manager, run the environment seed, provision the three demo staff accounts, and confirm they are ready before recording. Run smoke tests in Mumbai for Textract, Polly, Auth, and the full publication/pickup flow. If an AWS capability prevents the configured path, record the observation in the changelog and verify the documented fallback. Mock adapters are suitable for local checks. The submitted demo must show deployed AWS calls.
5. Set a small billing alert before testing. Estimate cost using counts of OCR pages, characters actually synthesised, DynamoDB read/write units including transactions, Lambda calls, storage, and requests against Mumbai pricing. Do not assume credits are available or that an alert caps spend. Disable or delete demo infrastructure after judging when the team no longer needs it. Confirm teardown separately before removing audit or demo data. [Textract pricing](https://aws.amazon.com/textract/pricing/) · [Polly pricing](https://aws.amazon.com/polly/pricing/) · [DynamoDB pricing](https://aws.amazon.com/dynamodb/pricing/on-demand/)

### Operational defaults

Use exact browser origins, HTTPS, secret-free access logs, short-lived signed URLs, and restricted IAM. Store no names, addresses of guardians, contact numbers, identity documents, or actual school rosters in the demo. Keep fixture pickup locations fictional. Use `requestId` and opaque record IDs to trace failures. Configure CloudWatch for API 5xx, failed OCR, dead-letter queue depth, and publication errors. Log duplicate pickup attempts as an outcome count. Set demo log retention to 14 days, document and audio lifecycle expiry to 30 days, and configure retention for any real pilot separately after institutional review. Use a no-referrer policy on the family route. Use `NoStore` on capability responses and avoid credential-bearing loading or error telemetry.

| Symptom | Diagnose and recover |
|---|---|
| OCR stays pending | Check attempt status, completion queue and Textract job. Let the coordinator enter values manually. When retrying use the same attempt if startup status was uncertain. Use a new attempt only after a terminal error. |
| Reviewer sees stale information | Reload the latest version. If the underlying source changed, have the coordinator resubmit the corrected case for review. |
| Publish times out | Re-read the campaign. If published, load existing previews. If still approved, repeat the same publish. A transaction conflict does not produce a partial batch. |
| Parent cannot play audio | Keep text, amount, and code visible. Retry the audio route and check Polly and signed-URL logs by request ID. |
| Operator loses the network | Keep the same request key until the response is resolved. Reconnect and retry before treating the pickup as confirmed. If response is already committed the API returns its original receipt. |
| Totals disagree | Retrieve a consistent report, compare receipts with pass rows, and reconcile from audit. Record the incident. Avoid editing individual records from the console during reconciliation. |

## 6. Verification checklist

| Level | Scenarios and assertions |
|---|---|
| Domain | Parse ISO dates and review ambiguous dates. Verify approved-date intersection, inclusion of explicitly approved Bal Vatika only, excluded IX–XII, invalid rate ranges, integer quantities, optional material cost, and forbidden state transitions. |
| OCR integration | Use clean English, Devanagari, mixed layout, Gurmukhi/manual, blurry, multi-page, and missing-date samples. Test callback before job ID is written, duplicate callback, failed job, late result after confirmation, and upload replacement. Confirm a pinned source version persists. |
| Scope and approvals | Test missing/invalid token, wrong school or pickup site, role mismatch, coordinator attempting approval, duplicate covered dates, unsupported school/class, stale version, and no separate approval source. |
| Publication | Race two publication attempts, retry after a simulated lost response, verify deterministic collision handling, and reject a deliberately oversized roster before transaction submission. Prove a forced transaction failure leaves zero new passes. |
| Family and accessibility | Check invalid, tampered, and expired links, closed and cancelled views, both text languages, narrow viewport, keyboard navigation, and audio failure. Listen to digits, address, dates, and amounts against the approved text. |
| Redemption | Race two operator requests, simulate response loss and retry, tamper with an idempotency key on another pass, test before opening and at the closing instant, and race cancellation against redemption. Confirm collected counts and audit are correct. |
| Reports and delivery | Compare CSV, dashboard, and receipt totals. Verify no credentials appear in reports, browser URLs sent to the server, or logs. Verify the family page and video outside a signed-in staff browser. |

Release only when the PRD acceptance criteria and deployed smoke checks pass. Include the public repository, short write-up, and a public or unlisted YouTube video under three minutes. Explain where AWS runs in the actual demo, and list AI coding tools used if applicable. [Winter Hacks rules](https://www.wemakedevs.org/aws/winter/rules) · [Winter Hacks judging](https://www.wemakedevs.org/aws/winter#judging)

## 7. Where future work fits

- **Notice interpretation** returns candidates with source evidence. The verified closure schema and approval rules remain the downstream contract.
- **Policy calculation** accepts an explicit school scope, roster, dates, and versioned policy, and returns a reproducible allocation. Preserve the issued snapshot so newer rules never rewrite past passes.
- **Family presentation and delivery** consume approved pass information. The preview implementation has a narrow delivery interface so team changes can attach here without changing eligibility or pickup.
- **Pickup and reporting** share a committed receipt and audit contract. Reports use state and receipt data, and pickup confirmation owns the transaction.

Treat these as module boundaries, without building empty frameworks. A future addition should name the boundary it changes, describe how historical records keep working, and add a changelog entry. A pilot must verify its own authority, data handling, language, and fulfilment before using other settings or real records.
