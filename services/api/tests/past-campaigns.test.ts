import { describe, expect, it } from 'vitest';
import {
  MemoryDocumentStorage,
  MemoryTextractStarter,
  MemoryTokenSecret,
} from '../src/adapters/memoryAdapters.js';
import { MemoryPoshanPassRepository } from '../src/repos/memoryRepo.js';
import { SAMPLE_SCHOOL_DIR, seedFixturesIntoRepository } from '../src/seed.js';
import { SAMPLE_HISTORY_SCHOOL, SAMPLE_HISTORY_STAFF, seedPastCampaigns } from '../src/seedPastCampaigns.js';

describe('sample school history', () => {
  it('closes past campaigns through the real workflow, with totals that reconcile', async () => {
    const repo = new MemoryPoshanPassRepository();
    await seedFixturesIntoRepository(repo, SAMPLE_SCHOOL_DIR);
    const storage = new MemoryDocumentStorage();
    const seed = () => seedPastCampaigns({
      repo,
      storage,
      textractStarter: new MemoryTextractStarter(repo, storage),
      tokenSecret: new MemoryTokenSecret(),
      putDocument: (key, bytes) => { storage.putObject(key, bytes); },
      staffSubs: SAMPLE_HISTORY_STAFF, schoolId: SAMPLE_HISTORY_SCHOOL,
    });

    await seed();
    const stock = await repo.getStock(SAMPLE_HISTORY_SCHOOL, 'site-hall-01');
    // The cloud seeder uses the same history function. A repeat must not create
    // duplicate historical pickups or add another shipment.
    await seed();
    expect(await repo.getStock(SAMPLE_HISTORY_SCHOOL, 'site-hall-01')).toEqual(stock);
    expect(stock.reservedGrams).toBe(0);
    const { items } = await repo.listCampaignsBySchool(SAMPLE_HISTORY_SCHOOL);
    expect(stock.distributedGrams).toBe(items.reduce((sum, campaign) => sum + campaign.collectedGrainGrams, 0));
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
