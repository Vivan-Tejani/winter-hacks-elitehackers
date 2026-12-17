# PoshanPass — Product requirements

**Version 1.0 · 17 December 2026 · Status: ready for implementation review**

Read with the [build and operations guide](POSHANPASS-BUILD-GUIDE.md) and the [shared changelog](CHANGELOG.md). The three documents are designed to live together in the team repository.

## Product and outcome

PoshanPass helps school staff turn an **authorised winter food distribution** into a pickup plan families can understand and officials can reconcile. A school coordinator uploads a closure notice and checks the extracted details. An authorised reviewer approves the case and its allocation. A parent opens a mobile pass, hears the pickup instructions in Hindi, and presents a one-time code. A staff member records collection, which updates the school’s report.

The audience for the prototype is the Winter Hacks judging panel. The intended product users are school coordinators, officials authorised to approve distribution, parents or guardians, and pickup staff. The team has no institutional access or real student data. Use one fictional government school and district, synthetic roster entries, fictional orders, and real AWS processing. Show what a parent would receive through a labelled delivery preview. Do not collect real family contact details or send live messages.

### Why this problem

In January 2026, Ludhiana reporting described children losing access to school meals after winter holidays were extended. An education official said substitute distribution would need government directions. The research found no verified winter distribution approval or affected-student count for that case. Use it as the problem example. Use the fictional scenario to demonstrate the product. [Ludhiana reporting](https://timesofindia.indiatimes.com/city/ludhiana/winter-school-holiday-extension-leaves-neediest-students-hungry/articleshow/126458017.cms)

PM POSHAN already monitors meal delivery, and Madhya Pradesh’s state portal lists electronic Food Security Allowance orders. PoshanPass focuses on the handoff from a reviewed closure and approved allocation to family instructions and traceable physical collection. Avoid national-first claims. [PM POSHAN monitoring](https://informatics.nic.in/files/websites/april-2024/himachal-pradesh.php) · [Madhya Pradesh PM POSHAN portal](https://pmposhan.mp.gov.in/)

## Scope and decisions

| Area | Version 1 commitment |
|---|---|
| Deployment | One fictional district, one eligible school, one staffed pickup location per campaign, up to 80 passes and 14 covered dates per campaign. |
| Students | One pass per included student. Support Classes I–VIII and recognise Bal Vatika as an explicitly selectable, separately recorded band. Include it only when the policy, school roster, and approval all cover it. |
| Notice languages | English and Hindi extraction with human review. Punjabi/Gurmukhi and other unsupported formats use manual entry alongside the uploaded source. |
| Family access | Mobile web link with no account, bilingual text, Hindi audio, and a separately redeemable pickup code. The staff view provides a labelled delivery preview. |
| Distribution | One full foodgrain pickup per student. Record any approved cooking or material-cost amount separately. Pickup confirms only the food handed over. |
| Exclusions | Actual government integration or electronic signature, live outbound messaging, payments, and allocation changes after passes are issued. Use a named fictional approver role. |

**How authority works.** A closure notice starts review. Staff record the approval reference, issuer, scope, and source separately. A timing change, holiday, or hybrid schedule grants no permission within the application by itself. The NFSA excludes school holidays from the regular meal entitlement, Rule 9 addresses meals missed on school days, and PM POSHAN guidance provides for support in declared disasters. These are distinct grounds. For a real application, have the competent authority confirm which basis applies and what has actually been authorised. [NFSA](https://nfsa.gov.in/nfsa) · [Mid-Day Meal Rules, Rule 9](https://pmposhan.education.gov.in/Files/MDM_Rules/MDM_Rules_2015.pdf#page=3) · [Ministry disaster guidance](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2082323&lang=2&reg=3)

## Requirements

| ID | User and action | Acceptance condition |
|---|---|---|
| P01 | Coordinator uploads a notice and reviews the source alongside suggestions for issuer, reference, closure dates, and classes. | Extraction progress is visible. Suggestions are marked unverified. Missing or incorrect values can be entered or corrected manually. |
| P02 | Coordinator chooses explicit covered dates, checks class and school coverage, reviews the roster, and enters pickup location and hours. | Every included date and class is visible. Invalid or ambiguous calendars, unsupported groups, empty rosters, and invalid pickup windows prevent submission. |
| P03 | Coordinator attaches or references a separate distribution approval and selects a policy version. Approver reviews the two sources and allocation. | A distinct scoped staff identity approves the exact submission version. The approver can return a draft with a reason. Stale data or insufficient authorisation blocks approval. |
| P04 | Coordinator publishes the approved campaign and opens its delivery previews. | All passes become available together. Any retry yields the same passes. Each preview is marked **Demo delivery preview** and displays the same information the family pass uses. |
| P05 | Guardian opens a pass and checks what is available, where to go, the hours, the code, and current status. | At a 360 px viewport, the details and code are readable without horizontal scrolling. The pass has a Hindi language option, a playback button, and visible text if audio is unavailable. No name or phone number is required. |
| P06 | Operator checks a code, hands over the stated amount, then confirms pickup. | Confirmation is possible only during the allowed window. The receipt shows the quantity, time, and receipt reference. A second device cannot confirm the same pass. Replaying the first request returns the same receipt. |
| P07 | Staff view the campaign summary and download a CSV. | Issued passes equal collected plus uncollected passes, with uncollected reasons visible after closure or cancellation. Planned and collected food quantities reconcile to the underlying passes. Reports expose no pickup codes or family tokens. |
| P08 | Approver cancels an active campaign or staff close it once pickup ends. | Further redemptions stop. Existing pickups stay in the report. The audit captures the actor, time, and reason for cancellation. |

### Calculation example for the demo

Choose eight fictional roster entries, then include one primary student and one upper-primary student in the main camera sequence. The example policy uses 100 g and 150 g per day respectively. A fictional authority approves three explicit school days. The two passes show **300 g** and **450 g**, for **750 g** across the two examples. Use a clearly labelled sample material-cost policy if showing that ledger. The Ministry’s order effective 1 May 2025 illustrates why rates have to be versioned. Its ₹6.78 and ₹10.17 values are historical reference rates, not an assumption about the current payable amount for this case. [Ministry foodgrain norms](https://sansad.in/getFile/lsapps/loksabhaquestions/annex/184/AU107_1RNOYo.pdf?source=lsapps#page=1) · [May 2025 material-cost order](https://pmposhan.education.gov.in/Files/Cooking_Cost_Revision/Revision%20of%20Material%20Cost_wef-1-may-2025.pdf#page=1)

## User experience and demo

- **Staff workspace.** Lead with the campaign and its next action. Put the original source and extracted fields side by side on desktop and stack them on narrow screens. Show publication and approval states in text. Keep the two source documents visually distinct.
- **Phone pass.** Lead with status, quantity, pickup location and hours, then code and audio. Offer Hindi and English text. Read the address and digits aloud in Hindi. Include the school-provided pickup instructions in the approved campaign. Display completed, unavailable, and ended states with practical next-step text.
- **Pickup station.** Keep one code field and one prominent confirmation action. Show the verified quantity before the handoff. If connectivity drops, direct the operator to retry the same confirmation when connected. A pickup only counts after the server returns a receipt.
- **Reconciliation.** Separate planned and collected quantities. An uncollected pass explains whether pickup remains open, has ended, or was cancelled. A grain pickup status never implies a cash payment.

| Video time | What judges see |
|---|---|
| 0:00–0:20 | The documented winter problem and a clear statement that the operating scenario is fictional. |
| 0:20–1:15 | Upload a notice, show Textract suggestions, fix one field, and show the separate approval and calculated amounts. Cut past the OCR wait using the completed state from the same upload. |
| 1:15–1:55 | Open the preview link on a phone, see the pickup details, and play the Polly-generated Hindi audio. |
| 1:55–2:45 | Confirm collection, show the same code rejected on a new attempt, and show the reconciliation totals. Leave space under the three-minute limit. |

**Success measures.** The demo should complete the full workflow twice from separate seeded campaigns, demonstrate that every issued pass matches the approved roster, and record exactly one collection when a code is submitted twice. In a real pilot, measure upload-to-approval time, OCR accuracy by field and script, whether guardians can repeat pickup details after one playback, collection within the approved window, and reconciliation accuracy. The team can report prototype results once measured and cite real outcomes only after a pilot.

## Extension and pilot boundaries

The [build guide](POSHANPASS-BUILD-GUIDE.md) defines boundaries for notice interpretation, policy calculation, family delivery, pickup, and reporting. Preserve those interfaces and historical snapshots as the team adds features. The shared changelog records new decisions and how they affect existing data and workflows. No additional features are specified here.

Before a real pilot, confirm the current operating authority, applicable state rules and rates, roster access, permitted distribution location, fallback for families without phone access, approval and correction procedures, and whether the school can reconcile with its existing systems. Have the participating institution review child and household data handling, retention, and any legal requirements. The demonstration’s controls and fictional data do not establish production readiness.
