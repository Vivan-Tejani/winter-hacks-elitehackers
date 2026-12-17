import type { FamilyPassStatus } from '@poshanpass/domain';

export type SupportedLanguage = 'en' | 'hi';

export interface FamilyPassCopy {
  brandTitle: string;
  languageLabel: string;
  englishOption: string;
  hindiOption: string;
  statusHeading: string;
  statusLabels: Record<FamilyPassStatus, string>;
  quantityLabel: string;
  locationLabel: string;
  hoursLabel: string;
  codeLabel: string;
  receiptLabel: string;
  audioHeading: string;
  playAudioButton: string;
  retryAudioButton: string;
  loadingAudio: string;
  audioErrorNotice: string;
  tokenMissing: string;
  passUnavailable: string;
  loadingPass: string;
}

export const FAMILY_PASS_COPY: Record<SupportedLanguage, FamilyPassCopy> = {
  en: {
    brandTitle: 'PoshanPass — Family Pickup Pass',
    languageLabel: 'Language',
    englishOption: 'English',
    hindiOption: 'हिन्दी',
    statusHeading: 'Pass status',
    statusLabels: {
      UPCOMING: 'Pickup upcoming',
      OPEN: 'Ready for pickup',
      COLLECTED: 'Collected',
      ENDED: 'Pickup window ended',
      CANCELLED: 'Campaign cancelled',
      UNAVAILABLE: 'Pass unavailable',
    },
    quantityLabel: 'Approved foodgrain',
    locationLabel: 'Pickup location',
    hoursLabel: 'Pickup date and hours',
    codeLabel: 'One-time pickup code',
    receiptLabel: 'Collection receipt',
    audioHeading: 'Hindi pickup audio',
    playAudioButton: 'Play Hindi audio',
    retryAudioButton: 'Retry audio',
    loadingAudio: 'Loading Hindi audio…',
    audioErrorNotice: 'Audio playback is currently unavailable. Please use the written details above.',
    tokenMissing: 'Open a signed family link in the format /pass#<token> to load an issued pass.',
    passUnavailable: 'This pass link is invalid, expired, or no longer available.',
    loadingPass: 'Loading pickup pass…',
  },
  hi: {
    brandTitle: 'पोषणपास — परिवार पिकअप पास',
    languageLabel: 'भाषा',
    englishOption: 'English',
    hindiOption: 'हिन्दी',
    statusHeading: 'पास की स्थिति',
    statusLabels: {
      UPCOMING: 'पिकअप शीघ्र शुरू होगा',
      OPEN: 'पिकअप के लिए तैयार',
      COLLECTED: 'खाद्यान्न प्राप्त हो चुका है',
      ENDED: 'पिकअप समय समाप्त',
      CANCELLED: 'अभियान रद्द',
      UNAVAILABLE: 'पास उपलब्ध नहीं है',
    },
    quantityLabel: 'स्वीकृत खाद्यान्न',
    locationLabel: 'पिकअप स्थान',
    hoursLabel: 'पिकअप तिथि और समय',
    codeLabel: 'एक-बार का पिकअप कोड',
    receiptLabel: 'प्राप्ति रसीद',
    audioHeading: 'हिन्दी में पिकअप निर्देश सुनें',
    playAudioButton: 'हिन्दी ऑडियो चलाएं',
    retryAudioButton: 'ऑडियो पुनः प्रयास करें',
    loadingAudio: 'हिन्दी ऑडियो लोड हो रहा है…',
    audioErrorNotice: 'ऑडियो अभी उपलब्ध नहीं है। कृपया ऊपर लिखे विवरण देखें।',
    tokenMissing: 'पास देखने के लिए /pass#<token> प्रारूप वाला परिवार लिंक खोलें।',
    passUnavailable: 'यह पास लिंक अमान्य है, समाप्त हो चुका है, या उपलब्ध नहीं है।',
    loadingPass: 'पास लोड हो रहा है…',
  },
};
