import { Fog } from './Fog.js';
import styles from './WinterScene.module.css';

const TREE =
  'M0 0C1-20-1-38 0-60M0-24C-7-34-15-39-20-52M0-32C8-42 14-46 18-60M0-44C-5-54-9-58-10-72M0-48C4-58 7-64 6-78M-12-41C-17-43-21-43-27-49M10-45C16-47 20-47 26-54';

function Trees({ at, stroke = '#7892a8' }: { at: readonly (readonly [number, number, number])[]; stroke?: string }) {
  return (
    <g fill="none" stroke={stroke} strokeWidth="2.6" strokeLinecap="round">
      {at.map(([x, y, scale]) => (
        <path key={x} d={TREE} transform={`translate(${x} ${y}) scale(${scale})`} />
      ))}
    </g>
  );
}

/** A hazy sun over foggy fields, behind the top of a page. Pale enough for dark text to sit on. */
export function WinterBackdrop({ fog = true }: { fog?: boolean }) {
  return (
    <div className={styles.backdrop} aria-hidden="true">
      <svg viewBox="0 0 1440 260" preserveAspectRatio="xMidYMax slice" focusable="false">
        <defs>
          <radialGradient id="wb-sun">
            <stop offset="0" stopColor="#fff0d3" />
            <stop offset=".17" stopColor="#ffe9c4" />
            <stop offset=".2" stopColor="#fbe3bf" stopOpacity=".75" />
            <stop offset=".55" stopColor="#f6e3c8" stopOpacity=".3" />
            <stop offset="1" stopColor="#f6e3c8" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="1090" cy="122" r="190" fill="url(#wb-sun)" />
        <path
          d="M0 176c26-12 44-4 62-10s30-14 54-8 40-6 66 2 48-8 76-4 46 10 74 4 40-14 70-8 52 8 82 2 46-12 78-4 50 6 80 0 42-14 72-6 54 8 84 2 44-12 76-6 48 12 80 4 50-12 78-6 46 10 78 4 46-16 76-8 52 8 80 2 44-10 70-2 60 6 104 4v96H0z"
          fill="#bccedb"
          opacity=".7"
        />
        <path
          d="M0 204c40-16 70-4 104-10s64-12 100-4 72 8 112 0 78-8 118 0 74 8 116 0 80-12 122-2 76 8 118 0 84-10 126-2 78 10 120 2 86-12 128-2 70 8 112 0 100-8 164 2v72H0z"
          fill="#bccfdb"
          opacity=".75"
        />
        <Trees at={[[950, 208, 1.05], [1250, 206, 1.15], [1330, 208, 0.75]]} stroke="#b0c4d2" />
      </svg>
      {fog && <Fog />}
    </div>
  );
}

/** Winter fields that close a page and fade through ground fog into the footer. */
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
      <defs>
        <linearGradient id="wt-field" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#a3b8a8" />
          <stop offset="1" stopColor="#e8eff5" />
        </linearGradient>
      </defs>
      <path
        d="M0 98c170-22 330-8 520-12s330-8 500 2 290 4 420-6v48H0z"
        fill="url(#wt-field)"
      />
    </svg>
  );
}
