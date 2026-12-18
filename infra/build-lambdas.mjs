// Bundles each Lambda into build/lambda/<name>/index.js and checks that it loads.
// SAM uses these folders as-is (SkipBuild), because it cannot resolve npm workspace packages.
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const lambdas = [
  { name: 'receipt-sms', entry: 'services/api/src/handlers/sms.ts', handler: 'handler' },
  { name: 'reminders', entry: 'services/api/src/handlers/reminders.ts', handler: 'handler' },
  { name: 'staff-api', entry: 'services/api/src/handlers/staff.ts', handler: 'handler' },
  { name: 'family-api', entry: 'services/api/src/handlers/family.ts', handler: 'handler' },
  { name: 'ocr-results', entry: 'services/ocr/src/index.ts', handler: 'ocrResultsHandler' },
];

// Placeholder values so handlers that validate their environment at startup can load.
const smokeEnv = {
  ...process.env,
  AWS_REGION: 'ap-south-1',
  TABLE_NAME: 'smoke',
  DOCUMENTS_BUCKET: 'smoke',
  AUDIO_BUCKET: 'smoke',
  TEXTRACT_TOPIC_ARN: 'smoke',
  TEXTRACT_ROLE_ARN: 'smoke',
  TOKEN_SECRET_ARN: 'smoke',
};

await Promise.all(
  lambdas.map(async ({ name, entry, handler }) => {
    const outdir = `${root}build/lambda/${name}`;
    rmSync(outdir, { recursive: true, force: true });
    await build({
      absWorkingDir: root,
      entryPoints: [entry],
      outfile: `${outdir}/index.js`,
      bundle: true,
      platform: 'node',
      // CommonJS: the AWS SDK's require() calls fail at startup in an ESM bundle.
      format: 'cjs',
      target: 'node24',
      sourcemap: true,
    });
    execFileSync(
      process.execPath,
      [
        '-e',
        'const m = require(process.argv[1]); if (typeof m[process.argv[2]] !== "function") throw new Error("Missing export " + process.argv[2]);',
        `${outdir}/index.js`,
        handler,
      ],
      { env: smokeEnv, stdio: 'inherit' },
    );
    console.log(`Built and loaded ${name}`);
  }),
);
