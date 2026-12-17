import type { FamilyPassStatus, PickupSite, PickupWindow } from '@poshanpass/domain';

export const TEMPLATE_VERSION = 'v1';

const HINDI_DIGITS: readonly string[] = [
  'शून्य',
  'एक',
  'दो',
  'तीन',
  'चार',
  'पांच',
  'छह',
  'सात',
  'आठ',
  'नौ',
];

export function digitsToHindiWords(code: string): string {
  return code
    .split('')
    .map((ch) => {
      const idx = Number(ch);
      return Number.isInteger(idx) && idx >= 0 && idx <= 9 ? HINDI_DIGITS[idx] : ch;
    })
    .join(', ');
}

export function formatPickupWindowIst(window: PickupWindow, locale: 'en-IN' | 'hi-IN'): string {
  const start = new Date(window.startsAt);
  const end = new Date(window.endsAt);

  const dateFmt = new Intl.DateTimeFormat(locale, {
    timeZone: window.timezone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const timeFmt = new Intl.DateTimeFormat(locale, {
    timeZone: window.timezone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  return `${dateFmt.format(start)}, ${timeFmt.format(start)} – ${timeFmt.format(end)} IST`;
}

export function formatGroupedCode(code: string): string {
  if (code.length !== 10) return code;
  return `${code.slice(0, 4)} ${code.slice(4, 7)} ${code.slice(7, 10)}`;
}

export function composeFamilyMessages(params: {
  status: FamilyPassStatus;
  grainGrams: number;
  pickupSite: PickupSite;
  pickupWindow: PickupWindow;
  pickupCode?: string;
}): { englishText: string; hindiText: string; hindiAudioScript: string } {
  const windowEn = formatPickupWindowIst(params.pickupWindow, 'en-IN');
  const windowHi = formatPickupWindowIst(params.pickupWindow, 'hi-IN');
  const siteHi = params.pickupSite.instructionsHi ?? params.pickupSite.instructions;

  if (params.status === 'COLLECTED') {
    return {
      englishText: `Foodgrain (${params.grainGrams} g) has already been collected at ${params.pickupSite.label}.`,
      hindiText: `आपका ${params.grainGrams} ग्राम खाद्यान्न ${params.pickupSite.label} से प्राप्त किया जा चुका है।`,
      hindiAudioScript: `नमस्ते। आपका ${params.grainGrams} ग्राम खाद्यान्न ${params.pickupSite.label} से प्राप्त किया जा चुका है।`,
    };
  }

  if (params.status === 'CANCELLED') {
    return {
      englishText: `This distribution campaign was cancelled by the authority. Contact the school before visiting ${params.pickupSite.label}.`,
      hindiText: `यह वितरण अभियान रद्द कर दिया गया है। स्कूल जाने से पहले विद्यालय से संपर्क करें।`,
      hindiAudioScript: `नमस्ते। यह वितरण अभियान रद्द कर दिया गया है। कृपया विद्यालय से संपर्क करें।`,
    };
  }

  if (params.status === 'ENDED') {
    return {
      englishText: `The pickup window (${windowEn}) has ended. Contact the school for any guidance.`,
      hindiText: `पिकअप का समय (${windowHi}) समाप्त हो चुका है। आगे की जानकारी के लिए विद्यालय से संपर्क करें।`,
      hindiAudioScript: `नमस्ते। पिकअप का समय समाप्त हो चुका है। अधिक जानकारी के लिए विद्यालय से संपर्क करें।`,
    };
  }

  const codeDigits = params.pickupCode ?? '';
  const codeSpokenHi = digitsToHindiWords(codeDigits);

  const englishText =
    `Approved foodgrain: ${params.grainGrams} g. ` +
    `Pickup location: ${params.pickupSite.label}. ${params.pickupSite.instructions} ` +
    `Time: ${windowEn}. Pickup code: ${formatGroupedCode(codeDigits)}.`;

  const hindiText =
    `स्वीकृत खाद्यान्न: ${params.grainGrams} ग्राम। ` +
    `पिकअप स्थान: ${params.pickupSite.label}। ${siteHi} ` +
    `समय: ${windowHi}। एक-बार का पिकअप कोड: ${formatGroupedCode(codeDigits)}।`;

  const hindiAudioScript =
    `नमस्ते। पोषणपास पिकअप निर्देश। ` +
    `आपका स्वीकृत खाद्यान्न ${params.grainGrams} ग्राम है। ` +
    `पिकअप स्थान ${params.pickupSite.label} है। ${siteHi} ` +
    `पिकअप समय ${windowHi} है। ` +
    `आपका एक-बार का कोड है: ${codeSpokenHi}। धन्यवाद।`;

  return { englishText, hindiText, hindiAudioScript };
}
