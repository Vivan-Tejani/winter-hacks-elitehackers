import { PollyS3AudioSynthesis, SecretsManagerTokenSecret } from '../adapters/awsAdapters.js';
import { DynamoPoshanPassRepository } from '../repos/dynamoRepo.js';
import { createFamilyHttpHandler } from '../routes/router.js';

const tableName = process.env['TABLE_NAME'];
const audioBucket = process.env['AUDIO_BUCKET'];
const tokenSecretArn = process.env['TOKEN_SECRET_ARN'];
const primaryVoice = process.env['POLLY_VOICE_PRIMARY'] === 'Aditi' ? 'Aditi' : 'Kajal';
const fallbackVoice = process.env['POLLY_VOICE_FALLBACK'] === 'Kajal' ? 'Kajal' : 'Aditi';

if (!tableName || !audioBucket || !tokenSecretArn) {
  throw new Error(
    'Missing required Lambda environment variables (TABLE_NAME, AUDIO_BUCKET, TOKEN_SECRET_ARN)',
  );
}

const repo = new DynamoPoshanPassRepository(tableName);
const tokenSecret = new SecretsManagerTokenSecret(tokenSecretArn);
const audio = new PollyS3AudioSynthesis(audioBucket, primaryVoice, fallbackVoice);

export const handler = createFamilyHttpHandler({
  repo,
  tokenSecret,
  audio,
});
