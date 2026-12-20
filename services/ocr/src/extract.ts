import {
  normalizeDevanagariDigitsAndSpaces,
  parseNoticeDateCandidates,
  type ClosureCause,
  type ParsedDateCandidate,
  type StudentBand,
} from '@poshanpass/domain';

export type DetectedScript = 'ENGLISH' | 'HINDI' | 'MIXED' | 'GURMUKHI' | 'UNREADABLE';

export interface SuggestedField<T> {
  value: T;
  excerpt: string;
  verified: false;
}

export interface NoticeOcrSuggestions {
  script: DetectedScript;
  requiresManualEntry: boolean;
  manualReason?: string;
  issuer?: SuggestedField<string>;
  orderReference?: SuggestedField<string>;
  dateCandidates: ParsedDateCandidate[];
  suggestedDates: string[];
  coveredBands: SuggestedField<StudentBand[]>;
  closureCause?: ClosureCause;
}

export function detectScriptProfile(text: string): DetectedScript {
  const gurmukhiCount = (text.match(/[\u0A00-\u0A7F]/g) ?? []).length;
  const devanagariCount = (text.match(/[\u0900-\u097F]/g) ?? []).length;
  const latinCount = (text.match(/[A-Za-z]/g) ?? []).length;

  if (gurmukhiCount >= 5) {
    return 'GURMUKHI';
  }
  if (devanagariCount + latinCount < 10) {
    return 'UNREADABLE';
  }
  if (devanagariCount > 0 && latinCount > 0) {
    return 'MIXED';
  }
  if (devanagariCount > 0) {
    return 'HINDI';
  }
  return 'ENGLISH';
}

function detectClosureCause(text: string): ClosureCause | undefined {
  if (/cold\s*wave|शीत\s*लहर/iu.test(text)) return 'COLD_WAVE';
  if (/\bfog\b|कोहर[ाे]/iu.test(text)) return 'DENSE_FOG';
  if (/winter\s+(?:vacation|holiday|break)|शीतकालीन/iu.test(text)) return 'WINTER_BREAK';
  return undefined;
}

/** "Date: 18 DEC 2026" or "दिनांक 18/12/2026", ending the line. */
const ISSUE_DATE =
  /(?:dated?|दिनांक)\s*[:-]?\s*\d{1,2}\s*[\s./-]\s*(?:\d{1,2}|[\p{L}\p{M}]+)\s*[\s./,-]\s*\d{4}\s*\.?\s*$/iu;

export function extractNoticeSuggestions(rawLines: readonly string[]): NoticeOcrSuggestions {
  const lines = rawLines.map((line) => line.trim()).filter((line) => line.length > 0);
  const fullText = lines.join('\n');
  const script = detectScriptProfile(fullText);

  if (script === 'GURMUKHI') {
    return {
      script,
      requiresManualEntry: true,
      manualReason:
        'Punjabi/Gurmukhi script detected. Automatic extraction is not supported in v1; enter fields manually alongside the uploaded source.',
      dateCandidates: [],
      suggestedDates: [],
      coveredBands: { value: [], excerpt: '', verified: false },
    };
  }

  if (script === 'UNREADABLE') {
    return {
      script,
      requiresManualEntry: true,
      manualReason:
        'Notice text could not be read reliably. Enter fields manually alongside the uploaded source.',
      dateCandidates: [],
      suggestedDates: [],
      coveredBands: { value: [], excerpt: '', verified: false },
    };
  }

  const normalizedLines = lines.map((line) => normalizeDevanagariDigitsAndSpaces(line));

  let issuer: SuggestedField<string> | undefined;
  for (const line of normalizedLines) {
    if (
      /\b(?:office of|district education|directorate|education department|collector|district magistrate)\b|कार्यालय|शिक्षा अधिकारी|जिला प्रशासन/iu.test(
        line,
      )
    ) {
      issuer = { value: line, excerpt: line, verified: false };
      break;
    }
  }

  let orderReference: SuggestedField<string> | undefined;
  for (const line of normalizedLines) {
    const match =
      /(?:order\s*ref(?:erence)?|ref(?:erence)?\s*no\.?|order\s*no\.?|memo\s*no\.?|क्रमांक|पत्रांक|(?:आदेश|पत्र)\s*(?:संख्या|सं\.?|क्र\.?))\s*[:#-]?\s*([A-Za-z0-9/_-]{3,})/iu.exec(
        line,
      );
    if (match?.[1]) {
      orderReference = {
        value: match[1].trim(),
        excerpt: line,
        verified: false,
      };
      break;
    }
  }

  // The order's own issue date is not a closure day. Drop it only where it clearly is one:
  // alone on its line, or beside the order number.
  const closureText = normalizedLines
    .map((line) =>
      /^\s*(?:dated?\b|दिनांक)/iu.test(line) || line === orderReference?.excerpt
        ? line.replace(ISSUE_DATE, '')
        : line,
    )
    .join('\n');
  const dateExtraction = parseNoticeDateCandidates(closureText);
  const suggestedDates = [
    ...new Set(
      dateExtraction.candidates
        .filter((c) => !c.ambiguous && c.isoDate !== null)
        .map((c) => c.isoDate as string),
    ),
  ].sort();

  const bands = new Set<StudentBand>();
  const bandExcerpts: string[] = [];

  for (const line of normalizedLines) {
    let matched = false;
    if (/bal\s*vati[a-z]{1,2}\b|बाल\s*वाटिका|anganwadi|आंगनवाड़ी/iu.test(line)) {
      bands.add('BAL_VATIKA');
      matched = true;
    }
    if (
      /\bclasses?\s*i\s*(?:to|-|–)\s*viii\b|\bclass\s*1\s*(?:to|-|–)\s*8\b|कक्षा\s*1\s*से\s*8/iu.test(
        line,
      )
    ) {
      bands.add('PRIMARY');
      bands.add('UPPER_PRIMARY');
      matched = true;
    }
    if (
      /\bprimary\b|\bclasses?\s*i\s*(?:to|-|–)\s*v\b|\bclass\s*[1-5]\b|कक्षा\s*1\s*से\s*5|प्राथमिक/iu.test(
        line,
      )
    ) {
      bands.add('PRIMARY');
      matched = true;
    }
    if (
      /\bupper\s*primary\b|\bclasses?\s*vi\s*(?:to|-|–)\s*viii\b|\bclass\s*[6-8]\b|कक्षा\s*6\s*से\s*8|उच्च\s*प्राथमिक/iu.test(
        line,
      )
    ) {
      bands.add('UPPER_PRIMARY');
      matched = true;
    }
    if (matched) {
      bandExcerpts.push(line);
    }
  }

  const closureCause = detectClosureCause(normalizedLines.join('\n'));
  const requiresManualEntry = dateExtraction.requiresManualReview || suggestedDates.length === 0;

  return {
    script,
    requiresManualEntry,
    ...(requiresManualEntry
      ? {
          manualReason:
            dateExtraction.requiresManualReview
              ? 'Ambiguous or open-ended dates found. Verify and enter explicit working dates manually.'
              : 'No explicit dates detected. Enter explicit working dates manually.',
        }
      : {}),
    ...(issuer ? { issuer } : {}),
    ...(orderReference ? { orderReference } : {}),
    ...(closureCause ? { closureCause } : {}),
    dateCandidates: dateExtraction.candidates,
    suggestedDates,
    coveredBands: {
      value: [...bands],
      excerpt: bandExcerpts.join(' | '),
      verified: false,
    },
  };
}
