/**
 * A made-up pass that anyone can open from the landing page without a link from a school.
 * The recording is Amazon Polly's Kajal voice, saved from the live stack. It speaks these exact
 * details, so change both together.
 */
export const SAMPLE_PASS_AUDIO = '/samples/sample-pass-hindi.mp3';

export const SAMPLE_PASS = {
  status: 'OPEN' as const,
  grainGrams: 300,
  materialCostPaise: null,
  band: 'PRIMARY',
  approvedDates: ['2026-12-21', '2026-12-22', '2026-12-23'],
  pickupSite: {
    siteId: 'site-hall-01',
    label: 'School main hall',
    labelHi: 'विद्यालय का मुख्य हॉल',
    instructions:
      'Enter by the main gate and show your 10-digit code at Counter 1. Please bring a bag.',
    instructionsHi:
      'मुख्य गेट से आएं और काउंटर 1 पर अपना 10 अंकों का कोड दिखाएं। कृपया थैला साथ लाएं।',
  },
  pickupWindow: {
    startsAt: '2026-12-18T11:30:00.000Z',
    endsAt: '2026-12-18T15:30:00.000Z',
    timezone: 'Asia/Kolkata' as const,
  },
  pickupCode: '2873621004',
  englishText:
    'Approved foodgrain: 300 g. Pickup location: School main hall. Enter by the main gate and show your 10-digit code at Counter 1. Please bring a bag. Time: 18 December 2026, 5:00 pm to 9:00 pm. Pickup code: 2873 621 004.',
  hindiText:
    'स्वीकृत खाद्यान्न: 300 ग्राम। पिकअप स्थान: विद्यालय का मुख्य हॉल। मुख्य गेट से आएं और काउंटर 1 पर अपना 10 अंकों का कोड दिखाएं। कृपया थैला साथ लाएं। समय: 18 दिसंबर 2026, शाम 5 से रात 9 बजे तक। एक-बार का पिकअप कोड: 2873 621 004।',
};
