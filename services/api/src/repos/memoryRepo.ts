import type {
  Campaign,
  PolicyVersion,
  RosterEntry,
  School,
  StaffAssignment,
} from '@poshanpass/domain';
import type { CampaignPage, PoshanPassRepository } from './types.js';

interface StoredCampaign {
  campaign: Campaign;
  createdAtIso: string;
}

/**
 * Deterministic in-memory repository for local development and automated tests.
 */
export class MemoryPoshanPassRepository implements PoshanPassRepository {
  private readonly staffBySub = new Map<string, StaffAssignment>();
  private readonly schoolsById = new Map<string, School>();
  private readonly rosterBySchool = new Map<string, Map<string, RosterEntry>>();
  private readonly policies = new Map<string, PolicyVersion>();
  private readonly campaignsById = new Map<string, StoredCampaign>();

  async getStaffAssignment(cognitoSub: string): Promise<StaffAssignment | null> {
    return this.staffBySub.get(cognitoSub) ?? null;
  }

  async upsertStaffAssignment(staff: StaffAssignment): Promise<void> {
    this.staffBySub.set(staff.cognitoSub, staff);
  }

  async getSchool(schoolId: string): Promise<School | null> {
    return this.schoolsById.get(schoolId) ?? null;
  }

  async upsertSchool(school: School): Promise<void> {
    this.schoolsById.set(school.schoolId, school);
  }

  async listRoster(schoolId: string): Promise<RosterEntry[]> {
    const map = this.rosterBySchool.get(schoolId);
    if (!map) {
      return [];
    }
    return [...map.values()].sort((a, b) => a.studentId.localeCompare(b.studentId));
  }

  async upsertRosterEntry(schoolId: string, entry: RosterEntry): Promise<void> {
    let map = this.rosterBySchool.get(schoolId);
    if (!map) {
      map = new Map<string, RosterEntry>();
      this.rosterBySchool.set(schoolId, map);
    }
    map.set(entry.studentId, entry);
  }

  async getPolicy(jurisdiction: string, version: number): Promise<PolicyVersion | null> {
    return this.policies.get(`${jurisdiction}#${version}`) ?? null;
  }

  async upsertPolicy(policy: PolicyVersion): Promise<void> {
    this.policies.set(`${policy.jurisdiction}#${policy.version}`, policy);
  }

  async listCampaignsBySchool(
    schoolId: string,
    options: { limit?: number; cursor?: string | null } = {},
  ): Promise<CampaignPage> {
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
    const matching = [...this.campaignsById.values()]
      .filter((entry) => entry.campaign.schoolId === schoolId)
      .sort((a, b) => {
        const cmp = b.createdAtIso.localeCompare(a.createdAtIso);
        return cmp !== 0 ? cmp : b.campaign.campaignId.localeCompare(a.campaign.campaignId);
      });

    let startIdx = 0;
    if (options.cursor) {
      const idx = matching.findIndex((entry) => entry.campaign.campaignId === options.cursor);
      if (idx >= 0) {
        startIdx = idx + 1;
      }
    }

    const slice = matching.slice(startIdx, startIdx + limit);
    const last = slice[slice.length - 1];
    const hasMore = startIdx + slice.length < matching.length;

    return {
      items: slice.map((entry) => entry.campaign),
      nextCursor: hasMore && last ? last.campaign.campaignId : null,
    };
  }

  async getCampaign(campaignId: string): Promise<Campaign | null> {
    return this.campaignsById.get(campaignId)?.campaign ?? null;
  }

  async saveCampaign(campaign: Campaign, createdAtIso?: string): Promise<void> {
    const existing = this.campaignsById.get(campaign.campaignId);
    this.campaignsById.set(campaign.campaignId, {
      campaign,
      createdAtIso: existing?.createdAtIso ?? createdAtIso ?? new Date().toISOString(),
    });
  }
}
