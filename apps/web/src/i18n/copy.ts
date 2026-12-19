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
  loadFailed: string;
  retryPass: string;
  winterNote: string;
  sampleNote: string;
  sampleBack: string;
}

export const FAMILY_PASS_COPY: Record<SupportedLanguage, FamilyPassCopy> = {
  en: {
    brandTitle: 'Food pickup pass',
    languageLabel: 'Language',
    englishOption: 'English',
    hindiOption: 'हिन्दी',
    statusHeading: 'Pass status',
    statusLabels: {
      UPCOMING: 'Pickup upcoming',
      OPEN: 'Ready for pickup',
      COLLECTED: 'Collected',
      ENDED: 'Pickup window ended',
      CANCELLED: 'Pickup cancelled',
      UNAVAILABLE: 'Pass unavailable',
    },
    quantityLabel: 'Your foodgrain',
    locationLabel: 'Where',
    hoursLabel: 'When',
    codeLabel: 'Show this code',
    receiptLabel: 'Collection receipt',
    audioHeading: 'Listen in Hindi',
    playAudioButton: 'Play Hindi audio',
    retryAudioButton: 'Retry audio',
    loadingAudio: 'Loading Hindi audio…',
    audioErrorNotice: 'Audio is not available right now. The same details are written here.',
    tokenMissing: 'Open the link your school sent you to see your pass.',
    passUnavailable: 'This link is not working or has expired. Please ask your school for help.',
    loadingPass: 'Loading pickup pass…',
    loadFailed: 'We couldn’t load your pass. Check your connection and try again.',
    retryPass: 'Retry loading pass',
    winterNote: 'Mornings can be foggy. Walk carefully and dress children warmly.',
    sampleNote: 'This is a sample pass. It cannot be used to collect food.',
    sampleBack: 'Back to PoshanPass',
  },
  hi: {
    brandTitle: 'राशन पिकअप पास',
    languageLabel: 'भाषा',
    englishOption: 'English',
    hindiOption: 'हिन्दी',
    statusHeading: 'पास की स्थिति',
    statusLabels: {
      UPCOMING: 'पिकअप शीघ्र शुरू होगा',
      OPEN: 'पिकअप के लिए तैयार',
      COLLECTED: 'खाद्यान्न प्राप्त हो चुका है',
      ENDED: 'पिकअप समय समाप्त',
      CANCELLED: 'पिकअप रद्द',
      UNAVAILABLE: 'पास उपलब्ध नहीं है',
    },
    quantityLabel: 'स्वीकृत खाद्यान्न',
    locationLabel: 'कहाँ',
    hoursLabel: 'कब',
    codeLabel: 'यह कोड दिखाएं',
    receiptLabel: 'प्राप्ति रसीद',
    audioHeading: 'हिन्दी में पिकअप निर्देश सुनें',
    playAudioButton: 'हिन्दी ऑडियो चलाएं',
    retryAudioButton: 'ऑडियो पुनः प्रयास करें',
    loadingAudio: 'हिन्दी ऑडियो लोड हो रहा है…',
    audioErrorNotice: 'ऑडियो अभी उपलब्ध नहीं है। यही विवरण यहाँ लिखे हैं।',
    tokenMissing: 'अपना पास देखने के लिए स्कूल से मिला लिंक खोलें।',
    passUnavailable: 'यह लिंक काम नहीं कर रहा या इसकी अवधि समाप्त हो गई है। कृपया स्कूल से संपर्क करें।',
    loadingPass: 'पास लोड हो रहा है…',
    loadFailed: 'पास नहीं खुल सका। इंटरनेट कनेक्शन जांचें और फिर कोशिश करें।',
    retryPass: 'पास फिर से खोलें',
    winterNote: 'सुबह कोहरा हो सकता है। संभलकर आएं और बच्चों को गर्म कपड़े पहनाएं।',
    sampleNote: 'यह नमूना पास है। इससे राशन नहीं मिलेगा।',
    sampleBack: 'पोषणपास पर वापस जाएं',
  },
};
