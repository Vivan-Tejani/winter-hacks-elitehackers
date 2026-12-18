import { Snow } from './Snow.js';
import styles from './WinterScene.module.css';

const TREE =
  'M0 0C1-20-1-38 0-60M0-24C-7-34-15-39-20-52M0-32C8-42 14-46 18-60M0-44C-5-54-9-58-10-72M0-48C4-58 7-64 6-78M-12-41C-17-43-21-43-27-49M10-45C16-47 20-47 26-54';

function Trees({ at }: { at: readonly (readonly [number, number, number])[] }) {
  return (
    <g fill="none" stroke="#7892a8" strokeWidth="2.6" strokeLinecap="round">
      {at.map(([x, y, scale]) => (
        <path key={x} d={TREE} transform={`translate(${x} ${y}) scale(${scale})`} />
      ))}
    </g>
  );
}

/** Pale snow peaks behind the top of a page. Pale enough for dark text to sit on. */
export function WinterBackdrop({ snow = true }: { snow?: boolean }) {
  return (
    <div className={styles.backdrop} aria-hidden="true">
      <svg viewBox="0 0 1440 260" preserveAspectRatio="xMidYMax slice" focusable="false">
        <path d="M0 210L90 150 150 178 250 92 330 158 400 122 490 186 570 148 650 190 760 104 850 168 930 120 1010 172 1120 70 1220 150 1290 112 1440 190V260H0z" fill="#afc5d6" />
        <path d="M250 92l-37 32 16-3 12 12 14-13 13 14 12-9 7 6zM760 104l-36 28 15-2 13 11 12-12 14 13 11-10 13 8zM1120 70l-44 41 19-5 14 14 14-15 16 17 12-12 17 7zM400 122l-24 19 13-2 9 8 10-8 14 3zM930 120l-26 23 14-3 10 9 11-9 18 4zM90 150l-27 18 15-1 10 8 12-9 16 3zM1290 112l-27 23 14-2 11 9 11-9 22 3z" fill="#f7fafc" />
        <path
          d="M0 214c130-26 260-14 400-20s240-18 380-6 250 8 360 0 200-8 300 2v70H0z"
          fill="#c9d9e5"
        />
      </svg>
      {snow && <Snow />}
    </div>
  );
}

/** Snowy ground that closes a page and runs into the footer. */
export function WinterTreeline({ onDark = false }: { onDark?: boolean }) {
  return (
    <svg
      className={styles.treeline}
      viewBox="0 0 1440 130"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M0 84c130-26 270-16 420-22s260-8 400 4 240 4 340-6 190-4 280 8v62H0z"
        fill={onDark ? '#54789a' : '#cbdae6'}
      />
      <Trees at={[[70, 96, 1], [128, 100, 0.65], [1180, 98, 0.7], [1262, 98, 1.1], [1370, 100, 0.8]]} />
      <path
        d="M0 106c170-22 330-8 520-12s330-8 500 2 290 4 420-6v40H0z"
        fill="#e8eff5"
      />
    </svg>
  );
}
