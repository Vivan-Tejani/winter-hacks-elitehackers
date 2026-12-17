export type SupportedLanguage = 'en' | 'hi';

export interface FamilyPassCopy {
  brandTitle: string;
  languageLabel: string;
  englishOption: string;
  hindiOption: string;
  statusHeading: string;
  placeholderStatus: string;
  quantityLabel: string;
  locationLabel: string;
  hoursLabel: string;
  codeLabel: string;
  audioHeading: string;
  audioUnavailableNotice: string;
  tokenMissing: string;
  tokenDetected: string;
}

export const FAMILY_PASS_COPY: Record<SupportedLanguage, FamilyPassCopy> = {
  en: {
    brandTitle: 'PoshanPass — Family Pickup Pass',
    languageLabel: 'Language',
    englishOption: 'English',
    hindiOption: 'हिन्दी',
    statusHeading: 'Pass status',
    placeholderStatus: 'Route shell ready (demo preview data connects in Phase 5)',
    quantityLabel: 'Approved foodgrain',
    locationLabel: 'Pickup location',
    hoursLabel: 'Pickup date and hours',
    codeLabel: 'One-time pickup code',
    audioHeading: 'Hindi pickup audio',
    audioUnavailableNotice:
      'Audio playback connects to Amazon Polly in Phase 5. Written pickup details remain visible below.',
    tokenMissing: 'Open a signed family link in the format /pass#<token> to load an issued pass.',
    tokenDetected: 'Pass fragment detected locally in browser (never placed in query URLs or logs).',
  },
  hi: {
    brandTitle: 'पोषणपास — परिवार पिकअप पास',
    languageLabel: 'भाषा',
    englishOption: 'English',
    hindiOption: 'हिन्दी',
    statusHeading: 'पास की स्थिति',
    placeholderStatus: 'रूट शेल तैयार है (डेमो डेटा चरण 5 में जुड़ेगा)',
    quantityLabel: 'स्वीकृत खाद्यान्न',
    locationLabel: 'पिकअप स्थान',
    hoursLabel: 'पिकअप तिथि और समय',
    codeLabel: 'एक-बार का पिकअप कोड',
    audioHeading: 'हिन्दी में पिकअप निर्देश सुनें',
    audioUnavailableNotice:
      'ऑडियो प्लेबैक चरण 5 में Amazon Polly से जुड़ेगा। लिखित विवरण नीचे हमेशा उपलब्ध रहेंगे।',
    tokenMissing: 'पास देखने के लिए /pass#<token> प्रारूप वाला परिवार लिंक खोलें।',
    tokenDetected: 'ब्राउज़र में स्थानीय रूप से पास टोकन प्राप्त हुआ।',
  },
};
