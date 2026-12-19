import { extractNoticeSuggestions, type NoticeOcrSuggestions } from '@poshanpass/ocr';
import { extractText, getDocumentProxy } from 'unpdf';

/** A closure notice is a page or two. Longer files are left for a person to read. */
const MAX_PAGES = 10;

/**
 * Reads a notice from the text stored inside a digital PDF. This covers for Textract when it
 * cannot start. Scans and photos hold no text, so they return null and staff type the details in.
 */
export async function suggestFromPdfText(bytes: Uint8Array): Promise<NoticeOcrSuggestions | null> {
  try {
    // A copy, because the PDF reader takes ownership of the buffer it is given.
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    if (pdf.numPages > MAX_PAGES) return null;
    const { text } = await extractText(pdf, { mergePages: false });
    const suggestions = extractNoticeSuggestions(text.join('\n').split('\n'));
    return suggestions.script === 'UNREADABLE' ? null : suggestions;
  } catch {
    return null;
  }
}
