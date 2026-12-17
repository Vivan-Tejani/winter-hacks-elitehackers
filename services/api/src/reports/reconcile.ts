import { computeFamilyPassStatus, DomainError, type Campaign } from '@poshanpass/domain';
import type { PoshanPassRepository } from '../repos/types.js';

export interface ReportPassRow {
  studentRef: string;
  grade: string;
  band: string;
  grainGrams: number;
  materialCostPaise: number | null;
  status: 'COLLECTED' | 'UNCOLLECTED';
  uncollectedReason: 'OPEN' | 'UPCOMING' | 'ENDED' | 'CANCELLED' | null;
  receiptId: string | null;
  collectedAt: string | null;
}

export interface CampaignReconciliationReport {
  campaignId: string;
  schoolId: string;
  state: Campaign['state'];
  version: number;
  generatedAt: string;
  totals: {
    issuedCount: number;
    collectedCount: number;
    uncollectedCount: number;
    plannedGrainGrams: number;
    collectedGrainGrams: number;
    uncollectedGrainGrams: number;
    plannedMaterialCostPaise: number | null;
  };
  uncollectedReasons: {
    OPEN: number;
    UPCOMING: number;
    ENDED: number;
    CANCELLED: number;
  };
  rows: ReportPassRow[];
}

export async function buildConsistentCampaignReport(params: {
  repo: PoshanPassRepository;
  campaignId: string;
  schoolId: string;
  nowMs?: number;
}): Promise<CampaignReconciliationReport> {
  const currentMs = params.nowMs ?? Date.now();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const campaignBefore = await params.repo.getCampaign(params.campaignId);
    if (!campaignBefore || campaignBefore.schoolId !== params.schoolId) {
      throw new DomainError('NOT_FOUND', 'Campaign not found.');
    }

    const passes = await params.repo.listCampaignPasses(params.campaignId);
    const campaignAfter = await params.repo.getCampaign(params.campaignId);
    if (
      !campaignAfter ||
      campaignAfter.version !== campaignBefore.version ||
      campaignAfter.collectedCount !== campaignBefore.collectedCount
    ) {
      continue;
    }

    const uncollectedReasons = { OPEN: 0, UPCOMING: 0, ENDED: 0, CANCELLED: 0 };
    let collectedCount = 0;
    let uncollectedCount = 0;
    let plannedGrainGrams = 0;
    let collectedGrainGrams = 0;

    const rows: ReportPassRow[] = passes.map((pass) => {
      plannedGrainGrams += pass.grainGrams;

      if (pass.state === 'COLLECTED') {
        collectedCount += 1;
        collectedGrainGrams += pass.grainGrams;
        return {
          studentRef: pass.studentRef,
          grade: pass.grade,
          band: pass.band,
          grainGrams: pass.grainGrams,
          materialCostPaise: pass.materialCostPaise,
          status: 'COLLECTED',
          uncollectedReason: null,
          receiptId: pass.receipt?.receiptId ?? null,
          collectedAt: pass.receipt?.collectedAt ?? null,
        };
      }

      uncollectedCount += 1;
      const derived = computeFamilyPassStatus(
        pass.state,
        campaignAfter.state,
        campaignAfter.pickupWindow,
        currentMs,
      );
      const reason: 'OPEN' | 'UPCOMING' | 'ENDED' | 'CANCELLED' =
        derived === 'CANCELLED'
          ? 'CANCELLED'
          : derived === 'ENDED' || derived === 'UNAVAILABLE'
            ? 'ENDED'
            : derived === 'UPCOMING'
              ? 'UPCOMING'
              : 'OPEN';

      uncollectedReasons[reason] += 1;

      return {
        studentRef: pass.studentRef,
        grade: pass.grade,
        band: pass.band,
        grainGrams: pass.grainGrams,
        materialCostPaise: pass.materialCostPaise,
        status: 'UNCOLLECTED',
        uncollectedReason: reason,
        receiptId: null,
        collectedAt: null,
      };
    });

    return {
      campaignId: campaignAfter.campaignId,
      schoolId: campaignAfter.schoolId,
      state: campaignAfter.state,
      version: campaignAfter.version,
      generatedAt: new Date(currentMs).toISOString(),
      totals: {
        issuedCount: passes.length,
        collectedCount,
        uncollectedCount,
        plannedGrainGrams,
        collectedGrainGrams,
        uncollectedGrainGrams: plannedGrainGrams - collectedGrainGrams,
        plannedMaterialCostPaise: campaignAfter.snapshot?.totalPlannedMaterialCostPaise ?? null,
      },
      uncollectedReasons,
      rows,
    };
  }

  throw new DomainError(
    'STALE_VERSION',
    'Campaign updated concurrently while building report. Please retry.',
  );
}

/**
 * Escapes spreadsheet formula prefixes (=, +, -, @, tab, CR) and quotes fields per RFC 4180.
 */
export function escapeCsvCell(value: string | number | null): string {
  const str = value === null ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function formatReportCsv(report: CampaignReconciliationReport): string {
  const headers = [
    'campaignId',
    'studentRef',
    'grade',
    'band',
    'grainGrams',
    'approvedMaterialCostPaise',
    'pickupStatus',
    'uncollectedReason',
    'receiptId',
    'collectedAt',
  ];

  const lines = [headers.map((h) => escapeCsvCell(h)).join(',')];
  for (const row of report.rows) {
    lines.push(
      [
        report.campaignId,
        row.studentRef,
        row.grade,
        row.band,
        row.grainGrams,
        row.materialCostPaise,
        row.status,
        row.uncollectedReason,
        row.receiptId,
        row.collectedAt,
      ]
        .map((cell) => escapeCsvCell(cell))
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}
