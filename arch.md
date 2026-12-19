# PoshanPass architecture

When a cold wave or dense fog closes a school in North India, children also miss the midday meal. PoshanPass turns an authorised dry-grain distribution into one pickup pass per student, readable and playable in Hindi, and a report that shows where every gram went.

This page explains how it is built on AWS and why. It is written from the code and from [`infra/template.yaml`](infra/template.yaml).

> **Status, 19 December 2026.** The `dev` stack is [live on AWS](https://d102vxlpvuvxwi.cloudfront.net). A full campaign has been run on it: sign-in for all three roles, upload, approval, publishing 55 passes, Hindi audio from Polly, one-time pickup and the report. Textract is the exception. The AWS account does not have access to it yet, so Bedrock reads the notices there. This was checked with a photo-style image of an English notice. The same workflow also runs locally, with in-memory stand-ins for AWS. All school and student data is synthetic.

**Contents:** [System](#1-system-at-a-glance) · [AWS services](#2-what-each-aws-service-does) · [Reading a notice](#3-reading-a-closure-notice) · [Campaign rules](#4-campaign-states-and-who-can-move-them) · [Publish and pickup](#5-publish-and-pickup) · [Data](#6-data-model) · [Security](#7-security-and-privacy) · [Failures](#8-what-happens-when-something-fails) · [Code and local mode](#9-code-layout-and-local-mode) · [Limits](#10-limits-and-next-steps)

## 1. System at a glance

```mermaid
flowchart TB
  staff["Staff<br/>coordinator, approver, operator"]
  family["Family<br/>phone, no login"]

  subgraph edge["Web and sign-in"]
    cf["CloudFront"]
    web[("S3<br/>web app")]
    cog["Cognito<br/>staff sign-in"]
  end

  subgraph api["API"]
    gw["API Gateway<br/>HTTP API"]
    stafffn["Lambda<br/>staff-api"]
    familyfn["Lambda<br/>family-api"]
  end

  subgraph data["Data and secrets"]
    ddb[("DynamoDB<br/>single table")]
    docs[("S3<br/>documents")]
    audio[("S3<br/>audio cache")]
    sm["Secrets Manager<br/>signing key"]
  end

  subgraph ocr["Document reading, asynchronous"]
    tx["Textract"]
    sns["SNS"]
    sqs["SQS"]
    dlq["Dead-letter queue"]
    ocrfn["Lambda<br/>ocr-results"]
  end

  polly["Polly<br/>Hindi voice"]

  staff --> cf
  family --> cf
  cf --> web
  staff --> cog
  staff -->|"JWT"| gw
  family -->|"signed pass token"| gw
  staff -->|"presigned upload"| docs
  gw --> stafffn
  gw --> familyfn
  stafffn --> ddb
  stafffn --> docs
  stafffn --> sm
  stafffn -->|"start job"| tx
  familyfn -->|"read only"| ddb
  familyfn --> sm
  familyfn --> polly
  familyfn --> audio
  tx -->|"reads file"| docs
  tx -->|"job done"| sns --> sqs --> ocrfn
  sqs -.->|"after 3 tries"| dlq
  ocrfn -->|"fetch text"| tx
  ocrfn -->|"suggestions"| ddb

  classDef person fill:#f3e3c3,stroke:#8a6a2f,color:#2b2110
  classDef compute fill:#f6d5bd,stroke:#a3562a,color:#2e1608
  classDef store fill:#cfe3f1,stroke:#2f6690,color:#0d2436
  classDef service fill:#dcd9ee,stroke:#5b5290,color:#1f1a3a
  class staff,family person
  class stafffn,familyfn,ocrfn compute
  class web,ddb,docs,audio store
  class cf,cog,gw,sm,tx,sns,sqs,dlq,polly service
  classDef zone fill:transparent,stroke:#7c8ea3,stroke-dasharray:4 3
  class edge,api,data,ocr zone
```

Four ideas shape the design:

1. **A closure notice is evidence, never permission.** Passes need a separate approval order and a second person's sign-off.
2. **Changes that must agree are written together.** Approving, publishing and collecting are each one DynamoDB transaction, so there is no half-published campaign.
3. **OCR suggests and a person decides.** Extracted fields stay suggestions until the coordinator confirms them.
4. **Families need no account.** They open one signed link, which can show their pass but cannot change anything.

## 2. What each AWS service does

Everything runs in `ap-south-1` (Mumbai), from one AWS SAM template that can create separate `dev` and `demo` stacks. Only `dev` is deployed so far.

| Service | Job here | Why this one |
|---|---|---|
| **CloudFront + S3** | Serves the React app over HTTPS from a private bucket | The bucket is readable only by the distribution (Origin Access Control). Security headers and page routing are handled at the edge |
| **Cognito** | Staff sign-in, with accounts created by an admin | Authorization Code with PKCE suits a browser app that cannot keep a secret |
| **API Gateway (HTTP API)** | Checks the staff token and its `poshanpass-api/staff` scope before any staff code runs | Only the health check and the two family routes are public. Throttled at 25 requests a second, burst 50 |
| **Lambda (Node.js 24, arm64)** | Three functions: `staff-api`, `family-api`, `ocr-results` | Split by who calls them, so each has its own permissions |
| **DynamoDB** | All records in one on-demand table | Multi-item transactions keep approvals, passes and counts consistent. Suits long idle periods between closures |
| **Textract** | Reads text from scanned notices | Takes the PDFs and photos schools already have. Runs asynchronously |
| **SNS + SQS + dead-letter queue** | Carries "job finished" messages to the OCR function | Retries failures and keeps the ones that never succeed |
| **Polly** | Speaks the pass in Hindi (Kajal neural voice, Aditi as fallback) | Helps a parent who finds listening easier than reading |
| **Secrets Manager** | Holds the key behind pickup codes and pass links | The key is never in the code or the template |
| **CloudWatch** | 14-day logs and three alarms | Watches API 5xx errors, OCR function errors and the dead-letter queue |

## 3. Reading a closure notice

```mermaid
sequenceDiagram
  autonumber
  actor C as Coordinator
  participant API as staff-api
  participant S3 as S3 documents
  participant DB as DynamoDB
  participant T as Textract
  participant Q as SNS and SQS
  participant W as ocr-results

  C->>API: Ask to upload a notice
  API-->>C: Presigned upload form
  C->>S3: Upload PDF or photo
  C->>API: Upload complete
  API->>S3: Check type, size, pages and pin the version
  C->>API: Create notice
  API->>DB: Save the OCR attempt first
  API->>T: Start job, attempt ID as request token
  API-->>C: Reading in progress
  T->>Q: Job finished
  Q->>W: Deliver message
  W->>T: Fetch the text
  W->>DB: Save suggestions if still the current attempt
  C->>API: Poll for the result
  API-->>C: Suggested dates and cause
  C->>API: Correct and confirm
```

- **The exact file is pinned.** The API checks the real file bytes (PDF, JPEG or PNG, up to 10 MB and 10 pages) and records the S3 version, so the document reviewed later is the one that was uploaded.
- **Late results are harmless.** The worker saves only if the attempt is still pending, still current, and the notice is not confirmed. A duplicate message changes nothing.
- **There is always a manual path.** Textract does not support Gurmukhi, so those notices, and unreadable ones, are typed in by hand.
- **Bedrock OCR fallback.** If Textract is unavailable or unsubscribed (`SubscriptionRequiredException` / `AccessDeniedException`), `staff-api` falls back to Amazon Bedrock (`apac.amazon.nova-lite-v1:0`) to transcribe the notice and feed the same `extractNoticeSuggestions` parser.

## 4. Campaign states and who can move them

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> IN_REVIEW: submit (coordinator)
  IN_REVIEW --> DRAFT: return with reason (approver)
  IN_REVIEW --> APPROVED: approve (approver)
  APPROVED --> PUBLISHED: publish (coordinator)
  PUBLISHED --> CLOSED: close after pickup ends (approver)
  APPROVED --> CANCELLED: cancel with reason (approver)
  PUBLISHED --> CANCELLED: cancel with reason (approver)
  CLOSED --> [*]
  CANCELLED --> [*]
```

| Role | Can do | Limited to |
|---|---|---|
| **Coordinator** | Upload and confirm documents, draft, submit, publish, share passes, view the report | Their school |
| **Approver** | Return, approve, cancel, close, view the report | Their school, and never a campaign they submitted |
| **Operator** | Look up a code, confirm a pickup | Their pickup site |

The rules live in [`packages/domain`](packages/domain/src/stateMachine.ts) as plain functions with no AWS code, so they can be tested directly.

- **The calculation is frozen on the draft.** A snapshot stores the policy version, working dates and every student's allocation: 100 g a day for Bal Vatika and Primary, 150 g for Upper Primary. These are sample policy rates. Changing a rate later does not rewrite an approved campaign.
- **Approval checks the sources again.** If the notice or order changed after the snapshot, approval is refused.
- **A version number protects every move.** If two people act on the same campaign, the second is asked to reload.

## 5. Publish and pickup

```mermaid
sequenceDiagram
  autonumber
  actor C as Coordinator
  actor F as Family
  actor O as Operator
  participant S as staff-api
  participant P as family-api
  participant DB as DynamoDB

  C->>S: Publish
  S->>DB: One transaction: campaign, audit, all passes
  S-->>C: One signed link per student
  C->>F: Share the link
  F->>P: Open the pass
  P->>P: Check signature and expiry
  P->>DB: Read pass and campaign
  P-->>F: Code, place, time, Hindi text
  F->>O: Say or show the 10-digit code
  O->>S: Look up the code
  S-->>O: Band, grain amount, status
  O->>S: Confirm pickup with Idempotency-Key
  S->>DB: One transaction: request, pass, counters, audit
  S-->>O: Receipt
```

Each important step is a single all-or-nothing write:

| Step | Written together | What it prevents |
|---|---|---|
| **Approve** | Campaign, audit entry, one reservation per covered date | Two approved campaigns covering the same school day |
| **Publish** | Campaign, audit entry, up to 80 passes | Some families getting a pass and others not |
| **Collect** | Request record, pass, campaign totals, audit entry | Collecting twice, or totals that disagree with the passes |
| **Cancel** | Campaign, audit entry, released dates (only if nothing was collected) | Cancelling over a pickup made at the same moment |

**If the connection drops during a pickup,** the operator's retry carries the same key and gets the original receipt. A new attempt on a used code is refused with `ALREADY_COLLECTED`.

**Issuance and collection have separate communication paths.** Coordinators share pass links manually. An optional one-way SMS confirms an ordinary or recovery collection to an opted-in guardian. The same transaction that records the handover inserts a receipt job. A scheduled Lambda claims due jobs through GSI1 and sends through AWS End User Messaging SMS. A separate SNS topic carries delivery reports. See [setup and failure handling](README.md#sms-receipts).

### Verified stock and recovery

A coordinator records physical grain deliveries by pickup site and delivery reference. Publishing a new campaign or approving a recovery moves grain from available to reserved in the same DynamoDB transaction that issues or approves the passes. A pickup moves reserved grain to distributed. Closing or cancelling a campaign releases uncollected grain. An approver can release an expired recovery, also atomically. Stock shortages leave the approved allocation and all pass records unchanged.

Existing campaigns published before stock tracking continue to redeem normally. Their prior allocation is not treated as a new reservation. Recovery has a separate signed pass, receipt and audit trail. Its pickup never increments the original campaign's counters.

## 6. Data model

One table, `poshanpass-<env>`. Records that are read or written together sit close together.

| Partition key | Sort key | Record |
|---|---|---|
| `SCHOOL#<id>` | `PROFILE` | School |
| | `STUDENT#<id>` | Roster entry, no name |
| | `FILE#<id>` | Uploaded document and its pinned version |
| | `NOTICE#<id>` | Closure notice |
| | `OCR_ATTEMPT#<noticeId>#<attemptId>` | One Textract run |
| | `APPROVAL#<id>` | Approval order |
| | `DAY#<date>` | Date reserved by an approved campaign |
| `CAMPAIGN#<id>` | `META` | State, version, frozen snapshot, totals |
| | `PASS#<codeDigest>` | One student's pass |
| | `REQUEST#<key>` | Pickup request, for safe retries |
| | `AUDIT#<time>#<id>` | Who did what, and when |
| `OCR_JOB#<attemptId>` | `REF` | Finds the notice for a finished Textract job |
| `STAFF#<sub>` | `PROFILE` | Role, district, school, pickup site |
| | `RATE#<minute>` | Pickup attempts, expires automatically |
| `POLICY#<jurisdiction>` | `VERSION#<n>` | Grain and cost rates |

- **One index, `GSI1`,** lists a school's campaigns by creation time (`SCHOOL#<id>#CAMPAIGNS`, `CREATED#<time>#<campaignId>`).
- **A pickup is a direct lookup.** The typed code becomes a digest, and the digest is the key. There is no search or scan.
- **Point-in-time recovery** is on for the table.

## 7. Security and privacy

**Staff access has three checks.** API Gateway validates the Cognito token and scope. The API then loads an active staff assignment from DynamoDB on every request. Finally, the domain rules check role, district, school and pickup site. Deactivating an assignment takes effect on the next request.

**Pickup codes are derived, not stored.** A code comes from HMAC-SHA256 over the campaign, student and a collision counter. The table keeps only a keyed digest, so a copy of the table alone does not reveal any code. Operators are limited to 30 pickup attempts a minute.

**A pass link is a signed capability.** It names one pass, is checked in constant time before any database read, and expires 7 days after pickup ends. The token sits after the `#` in the URL, so the browser does not send it when loading the page. Anyone holding the link can view that pass, so it should be shared like a ticket.

**Each function gets only the permissions it needs.**

| Function | DynamoDB | Other access |
|---|---|---|
| `staff-api` | Read and write | Documents bucket, start Textract jobs (with Bedrock Nova Lite fallback), signing key |
| `family-api` | **Read only** | Audio bucket, Polly, signing key |
| `ocr-results` | Read and write | Read Textract results |

**Contact privacy.** The roster contains no student names or phone numbers. Optional guardian numbers are encrypted in separate SMS records using a dedicated secret. The coordinator sees a masked number. Neither the family pass nor pickup and campaign reports include a guardian number. Documents and audio are encrypted, private and expire after 30 days. Preview and audio links last 5 minutes. Document text is not written to the logs.

## 8. What happens when something fails

| Failure | Response |
|---|---|
| Textract cannot read the notice | Notice is marked failed and the coordinator types the fields in |
| OCR message fails to process | Retried up to 3 times, then held in the dead-letter queue for 14 days with an alarm |
| OCR takes too long | The browser waits longer between checks and stops after 5 minutes. Manual entry stays available |
| Publish response is lost | Repeating it returns the already published campaign. No second set of passes |
| Two operators confirm the same pass | One succeeds and the other sees that it is already collected |
| Kajal voice is unavailable | Falls back to Aditi. The Hindi text is on the page either way |
| Two people change one campaign | The older version is rejected with a request to reload |

## 9. Code layout and local mode

```mermaid
flowchart LR
  webapp["apps/web<br/>React and Vite"] -->|"HTTP"| router["services/api<br/>routes"]
  webapp --> domain["packages/domain<br/>rules and schemas"]
  router --> domain
  router --> ports{{"ports<br/>storage, OCR, audio, secrets, data"}}
  ports -->|"on AWS"| aws["AWS adapters<br/>DynamoDB, S3, Textract, Polly"]
  ports -->|"on a laptop"| mem["Memory adapters<br/>no AWS account needed"]

  classDef app fill:#f6d5bd,stroke:#a3562a,color:#2e1608
  classDef core fill:#cfe3f1,stroke:#2f6690,color:#0d2436
  classDef edge fill:#dcd9ee,stroke:#5b5290,color:#1f1a3a
  class webapp,router app
  class domain,ports core
  class aws,mem edge
```

The same routes and rules run in both modes. Only the adapters change, so most of the product can be built and tested without an AWS account. The OCR worker is a separate package, [`services/ocr`](services/ocr/src).

To run it locally, use two terminals and open `http://localhost:5173`:

```bash
npm ci
npm --workspace=@poshanpass/api run dev   # terminal 1: API
npm run dev                               # terminal 2: web app
```

Tests: `npm test` covers the rules, API and OCR extraction. `npm run test:e2e` drives the workflow in a real browser, including accessibility checks. The automated tests use stubs for DynamoDB. The live table was checked by running a full campaign by hand on 18 December 2026. Deployment commands are in the [README](README.md#install-and-run).

## 10. Limits and next steps

| Limit today | Why | What would change it |
|---|---|---|
| 80 passes per campaign | Keeps publishing inside one DynamoDB transaction, which allows 100 items | Publish in batches behind a "publishing" state, and open passes only when every batch is written |
| 14 dates per campaign | Covers a typical winter closure and bounds the snapshot size | Split a longer closure into several campaigns |
| Alarms notify nobody yet | The template defines alarms without a recipient | Add an SNS topic with an email subscriber |
| Textract not yet tested live | The AWS account is refused with `SubscriptionRequiredException`. Bedrock reads the notice instead. If that fails too, a digital PDF is read from its own text and staff type in the details of a scan | Finish activating the account, then run the sample notice through the full reading path |
| Only the `dev` stack is live | One stack is enough for now | Deploy `demo` from the same template |
| Sample school and policy data | The team has no access to official records | Verify rates and authority with the district before any real use |
