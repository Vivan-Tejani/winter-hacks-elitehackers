const KEY = 'poshanpass:still';

export function isStill(): boolean {
  return document.documentElement.hasAttribute('data-still');
}

export function setStill(still: boolean): void {
  document.documentElement.toggleAttribute('data-still', still);
  try {
    localStorage.setItem(KEY, still ? '1' : '0');
  } catch {
    // Storage can be blocked; the choice then lasts until the page is reloaded.
  }
}

export function restoreMotionChoice(): void {
  try {
    if (localStorage.getItem(KEY) === '1') setStill(true);
  } catch {
    // Same as above.
  }
}
