/**
 * Single-table DynamoDB key builders matching Build Guide Section 2.
 */
export const Keys = {
  stock: (schoolId: string, siteId: string) => ({
    PK: `SCHOOL#${schoolId}`, SK: `STOCK#${encodeURIComponent(siteId)}`,
  }),
  stockReceipt: (schoolId: string, siteId: string, reference: string) => ({
    PK: `SCHOOL#${schoolId}`, SK: `STOCK_RECEIPT#${encodeURIComponent(siteId)}#${encodeURIComponent(reference)}`,
  }),
  staffProfile: (cognitoSub: string) => ({
    PK: `STAFF#${cognitoSub}`,
    SK: 'PROFILE',
  }),
  intervention: (schoolId: string, type: 'ALERT' | 'RECOVERY' | 'RECOVERY_EVENT', id = '') => ({
    PK: 'SCHOOL#' + schoolId, SK: type + '#' + id,
  }),
  review: (schoolId: string, studentId: string) => ({
    PK: 'SCHOOL#' + schoolId,
    SK: 'FOLLOWUP#' + encodeURIComponent(studentId),
  }),
  reviewEvent: (schoolId: string, studentId: string, version?: number) => ({
    PK: 'SCHOOL#' + schoolId,
    SK: 'FOLLOWUP_EVENT#' + encodeURIComponent(studentId) + '#' +
      (version === undefined ? '' : String(version).padStart(16, '0')),
  }),
  schoolProfile: (schoolId: string) => ({
    PK: `SCHOOL#${schoolId}`,
    SK: 'PROFILE',
  }),
  rosterEntry: (schoolId: string, studentId: string) => ({
    PK: `SCHOOL#${schoolId}`,
    SK: `STUDENT#${studentId}`,
  }),
  notice: (schoolId: string, noticeId: string) => ({
    PK: `SCHOOL#${schoolId}`,
    SK: `NOTICE#${noticeId}`,
  }),
  ocrAttempt: (schoolId: string, noticeId: string, attemptId: string) => ({
    PK: `SCHOOL#${schoolId}`,
    SK: `OCR_ATTEMPT#${noticeId}#${attemptId}`,
  }),
  /** Finds an attempt from a Textract JobTag, which is too short to carry the full key. */
  ocrJobTag: (attemptId: string) => ({
    PK: `OCR_JOB#${attemptId}`,
    SK: 'REF',
  }),
  approvalOrder: (schoolId: string, approvalId: string) => ({
    PK: `SCHOOL#${schoolId}`,
    SK: `APPROVAL#${approvalId}`,
  }),
  file: (schoolId: string, fileId: string) => ({
    PK: `SCHOOL#${schoolId}`,
    SK: `FILE#${fileId}`,
  }),
  policy: (jurisdiction: string, version: number) => ({
    PK: `POLICY#${jurisdiction}`,
    SK: `VERSION#${version}`,
  }),
  campaignMeta: (campaignId: string) => ({
    PK: `CAMPAIGN#${campaignId}`,
    SK: 'META',
  }),
  campaignSchoolIndex: (schoolId: string, createdAtIso: string, campaignId: string) => ({
    GSI1PK: `SCHOOL#${schoolId}#CAMPAIGNS`,
    GSI1SK: `CREATED#${createdAtIso}#${campaignId}`,
  }),
  pass: (campaignId: string, codeDigest: string) => ({
    PK: `CAMPAIGN#${campaignId}`,
    SK: `PASS#${codeDigest}`,
  }),
  pickupRequest: (campaignId: string, idempotencyUuid: string) => ({
    PK: `CAMPAIGN#${campaignId}`,
    SK: `REQUEST#${idempotencyUuid}`,
  }),
  audit: (campaignId: string, isoTimestamp: string, eventId: string) => ({
    PK: `CAMPAIGN#${campaignId}`,
    SK: `AUDIT#${isoTimestamp}#${eventId}`,
  }),
  schoolDateReservation: (schoolId: string, isoDate: string) => ({
    PK: `SCHOOL#${schoolId}`,
    SK: `DAY#${isoDate}`,
  }),
  operatorRateLimit: (cognitoSub: string, utcMinute: string) => ({
    PK: `STAFF#${cognitoSub}`,
    SK: `RATE#${utcMinute}`,
  }),
} as const;
