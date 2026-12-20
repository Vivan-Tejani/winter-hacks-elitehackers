# PoshanPass

Winter Hacks submission. [Demo video](https://youtu.be/1IZOn4U26Is) · [Live app](https://d102vxlpvuvxwi.cloudfront.net) · [Sample pass, no sign-in](https://d102vxlpvuvxwi.cloudfront.net/pass/sample) · [Code](https://github.com/Vivan-Tejani/winter-hacks-elitehackers)

## The problem

When a cold wave or dense fog closes a school, the midday meal stops too. India's school meal scheme reaches about 11.8 crore children. The rules owe a child grain and cooking money when a meal is missed on a school day, but they do not mention weather closures. An official has to order the grain. Then one school has to work out every child's share, tell every family, and prove where it all went.

PoshanPass is for the school staff who have to do that in a few days, and for parents who may find listening easier than reading.

## What we built

A school uploads its closure notice. PoshanPass fills in the dates and classes, and a person checks them. A district officer checks a separate approval order and signs off. Once enough grain is recorded, every family gets a pass with the amount, place, time and a code. The pass works in Hindi and English and can be played aloud in Hindi. At the counter, each code works once. The school ends up with a report that accounts for the grain, and a list of families to follow up with.

## Where AWS fits

- **Lambda, API Gateway and DynamoDB** run the workflow. Approving, publishing and collecting are each one DynamoDB transaction, so a campaign is never half published and a code is never used twice.
- **Polly** speaks each pass in Hindi.
- **Textract** reads scanned notices, with **SNS and SQS** carrying the results back. If Textract is unavailable, **Bedrock** (Nova Lite) reads the notice instead.
- **Cognito** signs in three separate roles, so no one can both approve food and hand it out.
- **S3 and CloudFront** keep documents private and serve the app.

All of it is one AWS SAM template in Mumbai, deployed by GitHub Actions.

## How we checked it

On 20 December 2026 we ran a full campaign on the live site, from a photo-style image of a notice to a pickup. 62 passes went out. The demo video shows that run.

| What could go wrong | What happens |
|---|---|
| The notice is read wrongly | Nothing counts until a person checks and confirms each detail |
| The school approves its own plan | Refused. A different person has to approve it |
| There is not enough grain | Publishing is refused until enough is recorded |
| Two counters use the same code at once | One pickup is recorded and the other is refused |
| The connection drops during a pickup | Staff retry and get the original receipt, not a second handover |

The project has 116 unit tests and 18 browser tests. They run before every deployment, and a failure stops it.

## What is real and what is not

The app is live and the full workflow has been run on AWS. The school, students, orders and grain rates are made up. Our AWS account is still waiting for Textract access, so Bedrock currently reads the notices on the live site. Staff still check every detail.

## What we have not proved yet

- No school has used it. We would start with one school and watch staff run a real pickup day.
- Reading Hindi notices. On the live site, Bedrock read an English notice that was tilted, creased and dim, but it misread two Hindi ones, once giving March for January. So the app does not suggest details from Hindi text, and staff type them in. Handwritten notices have not been tried.
- PoshanPass does not decide who is owed food. It only acts on an order that an official has approved.

## AI coding tools

We used Claude Code and OpenAI Codex.
