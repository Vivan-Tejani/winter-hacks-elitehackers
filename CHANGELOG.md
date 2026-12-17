# PoshanPass — shared changelog

Use this file for decisions and completed work the whole team needs to know about. Keep the newest entries first. Link the relevant issue, pull request, test results, or source when available. This baseline records design changes only.

## 1.0 design baseline · 17 December 2026

| Ref | Status | Decision or change | Reason and effect |
|---|---|---|---|
| D01 | Documented | Created the [PRD](POSHANPASS-PRD.md) and [build and operations guide](POSHANPASS-BUILD-GUIDE.md). | These define the agreed product and an implementation path from an empty repo. |
| D02 | Documented | Replaced automatic distribution on closure with a separate authority and approval gate. | An uploaded closure order is evidence for review. Publication requires the verified approval and explicit dates. The Ludhiana example is evidence of interrupted meals, with no verified support order found for that case. |
| D03 | Documented | Defined a fictional school, synthetic records, mobile pickup pass, Hindi audio, and labelled delivery preview. | The team has no institutional data access. The demo can still show a real approval-to-pickup workflow using fictional inputs. Live SMS, voice calls, and official system integrations are outside the baseline. |
| D04 | Documented | Added explicit working-day selection, immutable policy versions, and separate grain and cost amounts. | Rates and eligibility depend on the applicable authority and dates. Use reference figures to illustrate the demo and verify current local rules before a pilot. Bal Vatika is supported as a separate band when explicitly included. |
| D05 | Documented | Set OCR to Textract raw text detection with human verification. | Hindi is covered by supported text APIs. Gurmukhi or unreadable notices use manual entry. OCR informs review only. |
| D06 | Documented | Replaced asynchronous pass batch issuance from the earlier draft with one DynamoDB transaction. | The demo cap of 80 students makes all-or-nothing publication feasible and removes partial-batch recovery. OCR remains asynchronous. |
| D07 | Documented | Specified role and school scopes, protected family links, one-time pickup, request retries, and a reconciled report. | Protect parent-facing access and keep network retries or duplicate attempts from producing extra collections. |
| D08 | Documented | Kept future scope open at the notice, policy, delivery, pickup, and reporting interfaces. | The product team can propose additions later without changing the initial workflow or rewriting approved historical data. |

### Research decisions

- **Used.** The attached *PoshanPass Feasibility and Policy Research* informed the winter problem framing, the difference between a missed school meal and approval for distribution, state-system overlap, Hindi/Gurmukhi extraction limits, and the delivery preview decision. The PRD and build guide link to the public sources that support the adopted facts.
- **Qualified.** May 2025 material-cost values are dated reference figures. The prototype uses versioned sample policy data. A future operator would verify current rates and authority for each jurisdiction. The documentation makes no nationwide novelty, rollout, beneficiary-count, or cost guarantee.
- **Set aside.** DLT settings, live phone delivery, fiscal contribution ratios, and legal conclusions for production are outside the demo workflow. Their inclusion in the research does not make them requirements.
- **Verification at this entry.** Reviewed the research report and linked policy and service references. Application code, AWS deployment, and runtime tests have not started.

## Unreleased

### Phase owners

| Area | Owner |
|---|---|
| Product | _TBD — assign team member_ |
| AWS | _TBD — assign team member_ |
| Demo verification | _TBD — assign team member_ |

Add new work here. Use one entry per delivered behaviour or decision and move it into a dated release when the team is ready.

| Date | Owner | Type | Change and reason | Affected workflow or data | Evidence / verification | Status |
|---|---|---|---|---|---|---|
| 2026-12-18 | _TBD_ | Added | Phase 6 pickup and reports: school/pickup-site-scoped operator lookup & transactional redemption (`Idempotency-Key` bound to operator + code digest, server-clock window boundaries, 30/min operator rate limit, `ALREADY_COLLECTED` & conflict recovery), consistent reconciliation report (`issued == collected + uncollected`, uncollected reason counts, zero exposed credentials), RFC 4180 formula-escaped CSV export, and pickup station + reconciliation dashboard UI (`apps/web`). | `packages/domain`, `services/api`, `apps/web`, `infra/template.yaml` | `npm run typecheck`, `npm test` (34/34 Vitest checks), `npm run build`, `npm run test:e2e` (2/2 Playwright checks) | Verified locally |
| 2026-12-18 | _TBD_ | Added | Phase 5 publish and family pass: HMAC 10-digit code derivation with collision counters & keyed lookup digests, signed `/pass#<token>` capabilities (7-day expiry, constant-time check), atomic pass publication with lost-response idempotency, coordinator `Demo delivery preview` endpoint/UI, bilingual Hindi/English templates, Polly `hi-IN` Kajal/Aditi S3-cached audio adapter, and responsive `360px` `/pass` phone UI. | `packages/domain`, `services/api`, `apps/web`, `infra/template.yaml`, `tests/e2e` | `npm run typecheck`, `npm test` (32/32 Vitest checks), `npm run build`, `npm run test:e2e` (2/2 Playwright checks) | Verified locally |
| 2026-12-18 | _TBD_ | Added | Phase 4 staff workflow and OCR: PDF/JPEG/PNG validator (10 MB, magic bytes, unencrypted & <= 10 pages), S3/memory upload & version-pinning adapters, Textract starter + SNS/SQS worker (`services/ocr` with English/Hindi extraction, Gurmukhi/unreadable manual path, idempotent callbacks, late-confirmation protection), approval order endpoints, campaign drafting & atomic date-reservation approval/cancellation, and staff notice-review & campaign-review UI (`apps/web`). | `services/ocr/`, `services/api/`, `apps/web/`, `infra/template.yaml` | `npm run typecheck`, `npm test` (30/30 Vitest checks), `npm run build`, `npm run test:e2e` (2/2 Playwright checks) | Verified locally |
| 2026-12-18 | _TBD_ | Added | Phase 3 (local IaC & identity): expanded `infra/template.yaml` (DynamoDB + GSI1 + TTL + PITR, private S3 buckets + 30d lifecycle, CloudFront OAC + SPA routing + security headers, Cognito PKCE + `poshanpass-api/staff` scope, SNS/SQS + DLQ, least-privilege Lambda roles, 14d logs & alarms), `infra/params/{dev,demo}.json`, DynamoDB key builders & repo (`dynamoRepo`, `memoryRepo`), JWT/scope auth (`GET /v1/me`, `/v1/schools/{id}/campaigns`, `/v1/schools/{id}/roster`), fixture seeder, local dev server, and `apps/web` staff role-switching/Cognito auth shell. | `infra/`, `services/api/`, `apps/web/` | `npm run typecheck`, `npm test` (25/25 Vitest checks), `npm run build`, `npm run test:e2e` (2/2 Playwright checks) | Implemented (live AWS deploy in TODO below) |
| 2026-12-18 | _TBD_ | Added | Phase 2 rules and fixtures: domain schemas, error codes, ISO/Devanagari date validation & ambiguity detection, distinct-identity state machine, scoped role/district/school/site permissions, Bal Vatika/Primary/Upper-Primary allocation calculator (with excluded IX–XII and optional material cost), and synthetic demo fixtures (`school`, `staff-users`, 8-student `roster`, `closure-notice`, `approval-order`, `policy-v1`, bilingual & Gurmukhi notice text). | `packages/domain`, `fixtures/` | `npm run typecheck`, `npm test` (19/19 Vitest checks), `npm run build`, `npm run test:e2e` (2/2 Playwright checks) | Verified |
| 2026-12-18 | _TBD_ | Added | Phase 1 baseline monorepo: npm workspaces (`apps/web`, `packages/domain`, `services/api`, `services/ocr`, `tests/e2e`), strict TypeScript, Node 24 config, Vite + React Router route shells (`/staff`, `/staff/notices/new`, `/staff/campaigns/:id`, `/staff/campaigns/:id/pickup`, `/pass`), Vitest, Playwright, AWS SDK v3, SAM baseline template (`infra/template.yaml`), and `README.md`. | Repo structure, local dev/build/test tooling, staff & family route shells | `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e` | Verified |
| 2026-12-18 | _TBD_ | Decision | **AWS TODO (Deferred):** Install AWS SAM CLI, configure `poshanpass-dev` AWS profile in `ap-south-1`, run `sam validate --lint` / `sam build` / `sam deploy` (`dev` and `demo` stacks), configure Cognito callback/logout URLs and CORS, create Secrets Manager HMAC secret, provision 3 Cognito demo staff accounts, seed DynamoDB, and run live Mumbai smoke tests (Textract, Polly, Auth, DynamoDB transactions, CloudFront) + billing alert. | `infra/template.yaml`, Cognito, DynamoDB, S3, CloudFront, Secrets Manager, Textract, Polly | Deferred until AWS account setup | Proposed (TODO) |
| YYYY-MM-DD | Name | Added / Changed / Fixed / Decision | What changed and why | Screen, API, policy, data or operations | PR, test, or source link | Proposed / Implemented / Verified |

For a policy or architecture decision, include the options considered, the choice, effective version, and whether older snapshots or clients need migration. If a new decision supersedes one above, reference its decision ID. For a defect, state how it was triggered, the user-visible fix, and how it was verified.
