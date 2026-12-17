import { z } from 'zod';
import { DomainError } from './errors.js';

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validates that a string is a real YYYY-MM-DD calendar date (e.g., rejects 2026-02-29 or 2026-04-31).
 */
export function isValidIsoCalendarDate(value: string): boolean {
  if (!ISO_DATE_REGEX.test(value)) {
    return false;
  }
  const parts = value.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

export const IsoCalendarDateSchema = z
  .string()
  .refine(isValidIsoCalendarDate, { message: 'Must be a valid YYYY-MM-DD calendar date' });

export const UtcTimestampSchema = z.string().datetime({ offset: false });

export function assertValidIsoDate(value: string, field = 'date'): string {
  if (!isValidIsoCalendarDate(value)) {
    throw new DomainError('INVALID_DATE', `Invalid calendar date: ${value}`, [
      { field, message: `Invalid calendar date "${value}"` },
    ]);
  }
  return value;
}

/**
 * Deduplicates and lexicographically sorts explicit ISO dates.
 * School working days are never inferred by excluding weekends.
 */
export function normalizeExplicitDates(dates: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const date of dates) {
    assertValidIsoDate(date, 'dates');
    unique.add(date);
  }
  return [...unique].sort();
}

export function isDateInRange(date: string, start: string, end: string): boolean {
  assertValidIsoDate(date, 'date');
  assertValidIsoDate(start, 'start');
  assertValidIsoDate(end, 'end');
  return date >= start && date <= end;
}

const DEVANAGARI_DIGITS: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

export function normalizeDevanagariDigitsAndSpaces(input: string): string {
  return input
    .replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS[ch] ?? ch)
    .replace(/[ \t]+/g, ' ')
    .trim();
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  जनवरी: 1,
  feb: 2,
  february: 2,
  फरवरी: 2,
  mar: 3,
  march: 3,
  मार्च: 3,
  apr: 4,
  april: 4,
  अप्रैल: 4,
  may: 5,
  मई: 5,
  jun: 6,
  june: 6,
  जून: 6,
  jul: 7,
  july: 7,
  जुलाई: 7,
  aug: 8,
  august: 8,
  अगस्त: 8,
  sep: 9,
  sept: 9,
  september: 9,
  सितंबर: 9,
  सितम्बर: 9,
  oct: 10,
  october: 10,
  अक्टूबर: 10,
  nov: 11,
  november: 11,
  नवंबर: 11,
  नवम्बर: 11,
  dec: 12,
  december: 12,
  दिसंबर: 12,
  दिसम्बर: 12,
};

function toIsoDateString(year: number, month: number, day: number): string | null {
  const candidate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isValidIsoCalendarDate(candidate) ? candidate : null;
}

export interface ParsedDateCandidate {
  isoDate: string | null;
  excerpt: string;
  ambiguous: boolean;
  reason?: string;
}

export interface NoticeDateExtractionResult {
  candidates: ParsedDateCandidate[];
  requiresManualReview: boolean;
}

/**
 * Extracts explicit unambiguous dates from English/Hindi notice text and flags ambiguous phrases/formats.
 */
export function parseNoticeDateCandidates(rawText: string): NoticeDateExtractionResult {
  const text = normalizeDevanagariDigitsAndSpaces(rawText);
  const candidates: ParsedDateCandidate[] = [];
  const seenExcerpts = new Set<string>();
  let requiresManualReview = false;

  const pushCandidate = (candidate: ParsedDateCandidate) => {
    const key = `${candidate.isoDate ?? 'null'}:${candidate.excerpt}`;
    if (!seenExcerpts.has(key)) {
      seenExcerpts.add(key);
      candidates.push(candidate);
    }
    if (candidate.ambiguous) {
      requiresManualReview = true;
    }
  };

  // 1. Open-ended phrasing requires manual date entry
  const openEndedPattern = /\buntil further notice\b|\btill further orders?\b|अग्रिम आदेश तक/gi;
  for (const match of text.matchAll(openEndedPattern)) {
    pushCandidate({
      isoDate: null,
      excerpt: match[0],
      ambiguous: true,
      reason: 'Open-ended closure duration requires manual working-date selection.',
    });
  }

  // 2. Unambiguous ISO YYYY-MM-DD
  const isoPattern = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
  for (const match of text.matchAll(isoPattern)) {
    const iso = toIsoDateString(Number(match[1]), Number(match[2]), Number(match[3]));
    if (iso) {
      pushCandidate({ isoDate: iso, excerpt: match[0], ambiguous: false });
    } else {
      pushCandidate({
        isoDate: null,
        excerpt: match[0],
        ambiguous: true,
        reason: 'Invalid calendar date in notice.',
      });
    }
  }

  // 3. Written English / Hindi dates: "19 January 2026" or "19 जनवरी 2026"
  const writtenPattern = /(?:^|[\s,:(])(\d{1,2})\s+([A-Za-z]+|[\u0900-\u097F]+)\s+(\d{4})(?=$|[\s,.)।])/gu;
  for (const match of text.matchAll(writtenPattern)) {
    const day = Number(match[1]);
    const monthToken = (match[2] ?? '').toLowerCase();
    const year = Number(match[3]);
    const month = MONTH_MAP[monthToken];
    if (month !== undefined) {
      const excerpt = `${match[1]} ${match[2]} ${match[3]}`;
      const iso = toIsoDateString(year, month, day);
      if (iso) {
        pushCandidate({ isoDate: iso, excerpt, ambiguous: false });
      } else {
        pushCandidate({
          isoDate: null,
          excerpt,
          ambiguous: true,
          reason: 'Invalid calendar date in written date.',
        });
      }
    }
  }

  // 4. Numeric DD/MM/YYYY or DD-MM-YYYY: unambiguous only when first > 12 and second <= 12
  const numericPattern = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/g;
  for (const match of text.matchAll(numericPattern)) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const year = Number(match[3]);

    if (first <= 12 && second <= 12 && first !== second) {
      pushCandidate({
        isoDate: null,
        excerpt: match[0],
        ambiguous: true,
        reason: 'Ambiguous numeric date (could be DD/MM or MM/DD).',
      });
      continue;
    }

    const iso = toIsoDateString(year, second, first);
    if (iso) {
      pushCandidate({ isoDate: iso, excerpt: match[0], ambiguous: false });
    } else {
      pushCandidate({
        isoDate: null,
        excerpt: match[0],
        ambiguous: true,
        reason: 'Invalid numeric calendar date.',
      });
    }
  }

  return { candidates, requiresManualReview };
}
