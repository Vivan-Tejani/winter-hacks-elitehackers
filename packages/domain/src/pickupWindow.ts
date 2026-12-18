import type { PickupWindow } from './schemas.js';

const HINDI_DAY_PARTS = [
  { before: 4, label: 'रात' },
  { before: 12, label: 'सुबह' },
  { before: 16, label: 'दोपहर' },
  { before: 19, label: 'शाम' },
  { before: 24, label: 'रात' },
] as const;

function localParts(utcIso: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(utcIso));
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return { hour: Number(value('hour')), minute: value('minute') };
}

function formatTime(utcIso: string, timeZone: string, lang: 'en' | 'hi'): string {
  const { hour, minute } = localParts(utcIso, timeZone);
  const clock = hour % 12 || 12;
  if (lang === 'en') return `${clock}:${minute} ${hour < 12 ? 'am' : 'pm'}`;
  const dayPart = HINDI_DAY_PARTS.find((part) => hour < part.before)?.label;
  return `${dayPart} ${minute === '00' ? clock : `${clock}:${minute}`}`;
}

/**
 * Pickup hours as a family reads or hears them:
 * "19 December 2026, 9:00 am to 1:00 pm" / "19 दिसंबर 2026, सुबह 9 से दोपहर 1 बजे तक".
 */
export function formatPickupWindow(window: PickupWindow, lang: 'en' | 'hi'): string {
  const date = new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', {
    timeZone: window.timezone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const startDate = date.format(new Date(window.startsAt));
  const endDate = date.format(new Date(window.endsAt));
  const start = `${startDate}, ${formatTime(window.startsAt, window.timezone, lang)}`;
  const endTime = formatTime(window.endsAt, window.timezone, lang);
  const end = startDate === endDate ? endTime : `${endDate}, ${endTime}`;
  return lang === 'hi'
    ? `${start}${startDate === endDate ? '' : ' बजे'} से ${end} बजे तक`
    : `${start} to ${end}`;
}
