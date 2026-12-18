import { describe, expect, it } from 'vitest';
import {
  MemoryDocumentStorage,
  MemoryTextractStarter,
  MemoryTokenSecret,
} from '../src/adapters/memoryAdapters.js';
import { MemoryPoshanPassRepository } from '../src/repos/memoryRepo.js';
import { SAMPLE_SCHOOL_DIR, seedFixturesIntoRepository } from '../src/seed.js';
import { seedPastCampaigns } from '../src/seedPastCampaigns.js';

describe('sample school history', () => {
  it('closes past campaigns through the real workflow, with totals that reconcile', async () => {
    const repo = new MemoryPoshanPassRepository();
    await seedFixturesIntoRepository(repo, SAMPLE_SCHOOL_DIR);
    const storage = new MemoryDocumentStorage();
    await seedPastCampaigns({
      repo,
      storage,
      textractStarter: new MemoryTextractStarter(repo, storage),
      tokenSecret: new MemoryTokenSecret(),
    });

    const { items } = await repo.listCampaignsBySchool('school-demo-01');
    expect(items.map((c) => [c.state, c.issuedCount, c.collectedCount])).toEqual([
      ['CLOSED', 62, 61],
      ['CLOSED', 62, 59],
    ]);
    for (const campaign of items) {
      const passes = await repo.listCampaignPasses(campaign.campaignId);
      const collected = passes.filter((pass) => pass.state === 'COLLECTED');
      expect(collected).toHaveLength(campaign.collectedCount);
      expect(collected.reduce((sum, pass) => sum + pass.grainGrams, 0)).toBe(
        campaign.collectedGrainGrams,
      );
    }
  });
});
