import { Snow } from './Snow.js';
import styles from './WinterScene.module.css';

const TREE =
  'M0 0C1-20-1-38 0-60M0-24C-7-34-15-39-20-52M0-32C8-42 14-46 18-60M0-44C-5-54-9-58-10-72M0-48C4-58 7-64 6-78M-12-41C-17-43-21-43-27-49M10-45C16-47 20-47 26-54';

function Tree({ x, y, scale, opacity }: { x: number; y: number; scale: number; opacity: number }) {
  return (
    <path
      d={TREE}
      transform={`translate(${x} ${y}) scale(${scale})`}
      fill="none"
      stroke="#3c566e"
      strokeWidth="2.6"
      strokeLinecap="round"
      opacity={opacity}
    />
  );
}

/** A grown-up in a shawl. The folded shape is drawn from the feet up, so y is the ground. */
function Person({ x, y, scale, bag }: { x: number; y: number; scale: number; bag?: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`} fill="#2c4560">
      <circle cx="0" cy="-39" r="5.5" />
      <path d="M0-35C8-33 10-20 9-9L-9-9C-10-20-8-33 0-35Z" />
      <path d="M-5-10h3.6V0H-5zM2-10h3.6V0H2z" />
      {bag && <path d="M9-17c5 0 7 4 7 10H7c0-6 0-9 2-10z" fill="#c98f3a" />}
    </g>
  );
}

/** A foggy winter dawn on the plains: cold sky, low sun, one lit school. Decorative. */
export function WinterScene() {
  return (
    <>
    <Snow />
    <svg
      className={styles.scene}
      viewBox="0 0 1440 460"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="ws-sky" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#1d3a5c" />
          <stop offset=".3" stopColor="#3b6183" />
          <stop offset=".52" stopColor="#84a4ba" />
          <stop offset=".7" stopColor="#d9cfc0" />
          <stop offset=".82" stopColor="#f3dcbc" />
        </linearGradient>
        <radialGradient id="ws-glow">
          <stop offset="0" stopColor="#ffeccb" stopOpacity=".9" />
          <stop offset=".2" stopColor="#fde3bb" stopOpacity=".5" />
          <stop offset=".45" stopColor="#fbdcae" stopOpacity=".2" />
          <stop offset=".72" stopColor="#fbdcae" stopOpacity=".05" />
          <stop offset="1" stopColor="#fbdcae" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="ws-ground" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#b9cbd8" />
          <stop offset="1" stopColor="#e8eff5" />
        </linearGradient>
        <filter id="ws-mist" x="-20%" y="-150%" width="140%" height="400%">
          <feGaussianBlur stdDeviation="16" />
        </filter>
      </defs>

      <rect width="1440" height="460" fill="url(#ws-sky)" />
      <circle cx="560" cy="262" r="260" fill="url(#ws-glow)" />
      <circle cx="560" cy="262" r="27" fill="#fff1d8" opacity=".92" />

      {/* The Himalaya, seen from the plains on a clear cold morning */}
      <g transform="translate(0 102)" opacity=".8">
        <path d="M0 210L90 150 150 178 250 92 330 158 400 122 490 186 570 148 650 190 760 104 850 168 930 120 1010 172 1120 70 1220 150 1290 112 1440 190V260H0z" fill="#6f8fa9" />
        <path d="M250 92l-37 32 16-3 12 12 14-13 13 14 12-9 7 6zM760 104l-36 28 15-2 13 11 12-12 14 13 11-10 13 8zM1120 70l-44 41 19-5 14 14 14-15 16 17 12-12 17 7zM400 122l-24 19 13-2 9 8 10-8 14 3zM930 120l-26 23 14-3 10 9 11-9 18 4zM90 150l-27 18 15-1 10 8 12-9 16 3zM1290 112l-27 23 14-2 11 9 11-9 22 3z" fill="#f4f8fb" />
      </g>

      {/* Far tree lines fade into the fog */}
      <path
        d="M0 322c60-16 110-8 170-18s120-22 190-10 120 14 200 4 150-20 230-8 140 12 220 0 160-16 230-4 130 10 200 2v172H0z"
        fill="#a9bfce"
        opacity=".75"
      />
      <g className={styles.driftSlow} filter="url(#ws-mist)" fill="#eef3f6">
        <ellipse cx="300" cy="334" rx="330" ry="17" opacity=".8" />
        <ellipse cx="1080" cy="326" rx="380" ry="18" opacity=".75" />
      </g>
      <path
        d="M0 356c90-12 160-4 250-10s170-16 270-6 190 8 290 0 180-10 290-2 220 10 340-2v124H0z"
        fill="#93adc0"
        opacity=".8"
      />
      <Tree x={118} y={362} scale={1.15} opacity={0.5} />
      <Tree x={1290} y={360} scale={1.3} opacity={0.5} />
      <Tree x={960} y={356} scale={0.8} opacity={0.4} />

      <path
        d="M0 392c160-18 330-14 520-16s330-2 500 2 290 6 420-4v86H0z"
        fill="url(#ws-ground)"
      />

      {/* The school, the only warm light */}
      <g transform="translate(650 306)">
        <ellipse cx="112" cy="50" rx="180" ry="62" fill="url(#ws-glow)" opacity=".7" />
        <path d="M0 14h224v62H0z" fill="#4d6b84" />
        <path d="M-7 6h238v10H-7z" fill="#3b576f" />
        <path d="M82-13h60v20H82z" fill="#3b576f" />
        {/* Snow along the roof */}
        <path
          d="M-9 8c0-5 4-7 10-6s14-3 24-1 20-2 32 0 16-2 23 0v7c-6 3-12-1-18 1s-14 2-20-1-16 3-24 1-18 2-27-1zM144 8V1c10-2 18 1 28 0s18-2 28 0 18-2 26 0 8 3 7 7c-8 3-16 0-24 2s-16-2-26 0-24-2-39-2zM78-12c0-5 8-6 16-6s24-2 36 0 16 1 16 6c-10 3-20-1-32 1s-24-1-36-1z"
          fill="#f7fafc"
        />
        <text
          x="112"
          y="2"
          textAnchor="middle"
          fontSize="12"
          fontWeight="700"
          fill="#f6e3c4"
          fontFamily="Mukta, 'Nirmala UI', sans-serif"
        >
          विद्यालय
        </text>
        <g fill="#f9c56a">
          <path d="M20 30h26v20H20zM58 30h26v20H58zM140 30h26v20h-26zM178 30h26v20h-26z" />
          <path d="M98 28h28v48H98z" fill="#ffd894" />
        </g>
        <path
          d="M33 30v20M71 30v20M153 30v20M191 30v20M20 40h26M58 40h26M140 40h26M178 40h26"
          stroke="#4d6b84"
          strokeWidth="1.6"
        />
        <path d="M92 76h40l34 22H66z" fill="#ffe3b0" opacity=".55" />
        <path d="M12 16v60M52 16v60M91 16v60M133 16v60M172 16v60M212 16v60" stroke="#6d8aa1" strokeWidth="3" />
      </g>
      <Tree x={622} y={384} scale={1.05} opacity={0.8} />
      <Tree x={912} y={384} scale={1.2} opacity={0.8} />

      <Person x={704} y={402} scale={0.92} bag />
      <Person x={686} y={402} scale={0.6} />
      <Person x={806} y={404} scale={0.95} bag />
      {/* People warming up at a bonfire */}
      <ellipse cx="500" cy="396" rx="74" ry="34" fill="url(#ws-glow)" />
      <path d="M486 407l28-6M486 401l28 6" stroke="#4a3527" strokeWidth="4" strokeLinecap="round" />
      <g className={styles.flame}>
        <path d="M500 372c3 9 12 13 11 23-1 6-5 9-11 9s-11-4-11-10c0-9 9-12 11-22z" fill="#ef8f35" />
        <path d="M500 384c2 5 6 7 6 12 0 5-3 7-6 7s-6-2-6-6c0-5 4-8 6-13z" fill="#ffe09a" />
      </g>
      <Person x={456} y={406} scale={0.96} />
      <Person x={474} y={404} scale={0.6} />
      <Person x={548} y={406} scale={1} />
      <Person x={568} y={406} scale={0.64} />

      <g className={styles.drift} filter="url(#ws-mist)" fill="#f3f6f8">
        <ellipse cx="190" cy="402" rx="300" ry="14" opacity=".85" />
        <ellipse cx="800" cy="412" rx="380" ry="8" opacity=".8" />
        <ellipse cx="1290" cy="404" rx="300" ry="16" opacity=".85" />
      </g>
    </svg>
    </>
  );
}
