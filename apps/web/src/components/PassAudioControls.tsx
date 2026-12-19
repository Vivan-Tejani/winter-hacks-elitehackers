import { useEffect, useState, type CSSProperties } from 'react';
import type { SupportedLanguage } from '../i18n/copy.js';
import styles from './PassAudioControls.module.css';

function formatTime(seconds: number) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function PassAudioControls({ audio, lang }: {
  audio: HTMLAudioElement;
  lang: SupportedLanguage;
}) {
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const hindi = lang === 'hi';

  useEffect(() => {
    let frame = 0;
    const updatePosition = () => {
      // Only use the media clock, including while buffering or seeking.
      setElapsed(Math.round(audio.currentTime * 10) / 10);
    };
    const updateDuration = () => {
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
      updatePosition();
    };
    const tick = () => {
      updatePosition();
      frame = requestAnimationFrame(tick);
    };
    const updatePlayback = () => {
      const active = !audio.paused && !audio.ended;
      setPlaying(active);
      cancelAnimationFrame(frame);
      updatePosition();
      if (active) frame = requestAnimationFrame(tick);
    };
    const playbackEvents = ['play', 'pause', 'ended'] as const;
    const positionEvents = ['timeupdate', 'seeking', 'seeked'] as const;
    const durationEvents = ['loadedmetadata', 'durationchange', 'emptied'] as const;
    playbackEvents.forEach(event => audio.addEventListener(event, updatePlayback));
    positionEvents.forEach(event => audio.addEventListener(event, updatePosition));
    durationEvents.forEach(event => audio.addEventListener(event, updateDuration));
    updateDuration();
    updatePlayback();
    return () => {
      cancelAnimationFrame(frame);
      playbackEvents.forEach(event => audio.removeEventListener(event, updatePlayback));
      positionEvents.forEach(event => audio.removeEventListener(event, updatePosition));
      durationEvents.forEach(event => audio.removeEventListener(event, updateDuration));
    };
  }, [audio]);

  const position = Math.min(elapsed, duration);
  const progress = duration > 0 ? (position / duration) * 100 : 0;
  const label = playing
    ? (hindi ? 'हिन्दी ऑडियो रोकें' : 'Pause Hindi audio')
    : (hindi ? 'हिन्दी ऑडियो चलाएं' : 'Play Hindi audio');

  return (
    <div className={styles.controls}>
      <button
        type="button"
        className={styles.toggle}
        aria-label={label}
        onClick={() => {
          if (!audio.paused && !audio.ended) {
            audio.pause();
          } else {
            if (audio.ended) audio.currentTime = 0;
            void audio.play().catch(() => {});
          }
        }}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
          <path d={playing ? 'M8 5h3v14H8zm5 0h3v14h-3z' : 'M8 5v14l11-7z'} />
        </svg>
      </button>
      <div className={styles.timeline}>
        <input
          className={styles.seek}
          style={{ '--audio-progress': `${progress}%` } as CSSProperties}
          type="range"
          min={0}
          max={duration || 1}
          step="0.1"
          value={position}
          disabled={duration === 0}
          aria-label={hindi ? 'ऑडियो की स्थिति' : 'Audio position'}
          aria-valuetext={`${formatTime(position)} / ${duration ? formatTime(duration) : '–:––'}`}
          onChange={(event) => {
            const next = event.currentTarget.valueAsNumber;
            audio.currentTime = next;
            setElapsed(next);
          }}
        />
        <div className={styles.times} aria-hidden="true">
          <span>{formatTime(position)}</span>
          <span>{duration ? formatTime(duration) : '–:––'}</span>
        </div>
      </div>
    </div>
  );
}
