import type {
  Campaign,
  PolicyVersion,
  RosterEntry,
  School,
  StaffAssignment,
} from '@poshanpass/domain';

export interface CampaignPage {
  items: Campaign[];
  nextCursor: string | null;
}

export interface PoshanPassRepository {
  getStaffAssignment(cognitoSub: string): Promise<StaffAssignment | null>;
  upsertStaffAssignment(staff: StaffAssignment): Promise<void>;
  getSchool(schoolId: string): Promise<School | null>;
  upsertSchool(school: School): Promise<void>;
  listRoster(schoolId: string): Promise<RosterEntry[]>;
  upsertRosterEntry(schoolId: string, entry: RosterEntry): Promise<void>;
  getPolicy(jurisdiction: string, version: number): Promise<PolicyVersion | null>;
  upsertPolicy(policy: PolicyVersion): Promise<void>;
  listCampaignsBySchool(
    schoolId: string,
    options?: { limit?: number; cursor?: string | null },
  ): Promise<CampaignPage>;
  getCampaign(campaignId: string): Promise<Campaign | null>;
  saveCampaign(campaign: Campaign, createdAtIso?: string): Promise<void>;
}
