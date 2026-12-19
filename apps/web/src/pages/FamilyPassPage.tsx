import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { BackButton } from '../components/BackButton.js';
import { PassAudioControls } from '../components/PassAudioControls.js';
import type { FamilyPassStatus, PickupSite, PickupWindow } from '@poshanpass/domain';
import { formatPickupWindow } from '@poshanpass/domain/pickupWindow';
import { getAuthMode } from '../auth/staffAuth.js';
import { ApiClientError, apiFetch, getApiOrigin } from '../api/client.js';
import { FAMILY_PASS_COPY, type SupportedLanguage } from '../i18n/copy.js';
import { Logo } from '../components/Logo.js';
import { Icon } from '../components/Icon.js';
import { WinterScene } from '../components/WinterScene.js';
import { PassTicket } from '../components/PassTicket.js';
import { isWinter } from '../lib/ist.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { SAMPLE_PASS, SAMPLE_PASS_AUDIO } from './samplePass.js';
import styles from './FamilyPass.module.css';

interface FamilyPassResponse {
  recoveryRef?: string;
  status: FamilyPassStatus;
  grainGrams: number;
  materialCostPaise: number | null;
  band: string;
  approvedDates: string[];
  pickupSite: PickupSite;
  pickupWindow: PickupWindow;
  pickupCode?: string;
  receipt?: {
    receiptId: string;
    collectedAt: string;
    grainGrams: number;
  };
  englishText: string;
  hindiText: string;
}

interface FamilyAudioResponse {
  audioUrl: string;
  expiresAt: string;
  voiceId: string;
  hindiText: string;
}

const REFRESH_MS = 10_000;

export function FamilyPassPage({ sample = false }: { sample?: boolean }) {
  const { hash } = useLocation();
  const token = !sample && hash.startsWith('#') ? hash.slice(1) : '';
  return <FamilyPassContent key={token} sample={sample} token={token} />;
}

function FamilyPassContent({ sample, token }: { sample: boolean; token: string }) {
  usePageTitle(sample ? 'Sample food pickup pass' : 'Food pickup pass');
  const [lang, setLang] = useState<SupportedLanguage>('en');
  const [passData, setPassData] = useState<FamilyPassResponse | null>(sample ? SAMPLE_PASS : null);
  const [loadState, setLoadState] = useState<'loading' | 'settled' | 'failed'>(token ? 'loading' : 'settled');
  const [loadAttempt, setLoadAttempt] = useState(0);

  const copy = FAMILY_PASS_COPY[lang];

  useEffect(() => {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="referrer"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'referrer';
      document.head.appendChild(meta);
    }
    meta.content = 'no-referrer';
  }, []);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setLoadState('loading');

    void apiFetch<FamilyPassResponse>('/v1/family/pass', {
      method: 'POST',
      body: { token },
      signal: controller.signal,
    }).then((res) => {
      if (controller.signal.aborted) return;
      setPassData(res);
      setLoadState('settled');
    }).catch((err: unknown) => {
      if (controller.signal.aborted) return;
      const invalidLink = err instanceof ApiClientError &&
        (err.code === 'PASS_UNAVAILABLE' || err.code === 'VALIDATION_ERROR');
      setLoadState(invalidLink ? 'settled' : 'failed');
    });

    return () => controller.abort();
  }, [token, loadAttempt]);

  // A waiting pass turns to "Collected" by itself once the counter confirms it.
  const isWaiting = passData?.status === 'OPEN' || passData?.status === 'UPCOMING';
  useEffect(() => {
    if (!token || !isWaiting) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      if (document.hidden) return;
      try {
        const res = await apiFetch<FamilyPassResponse>('/v1/family/pass', {
          method: 'POST',
          body: { token },
        });
        if (!cancelled) setPassData(res);
      } catch {
        // Keep showing the last known pass; the next refresh tries again.
      }
    }, REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [token, isWaiting]);

  return (
    <div className={styles.page}>
      <WinterScene muted />
      <main className={styles.container} aria-labelledby="family-pass-title">
        <BackButton fallback="/" label={lang === 'hi' ? 'वापस' : 'Back'} />
        <div className={styles.topBar}>
          <h1 id="family-pass-title" className={styles.title} lang={lang}>
            <Logo />
            {copy.brandTitle}
          </h1>
          <div className={styles.langGroup} role="group" aria-label={copy.languageLabel}>
            <button
              type="button"
              className={`${styles.langButton} ${lang === 'en' ? styles.langButtonActive : ''}`}
              aria-pressed={lang === 'en'}
              onClick={() => setLang('en')}
            >
              {copy.englishOption}
            </button>
            <button
              type="button"
              className={`${styles.langButton} ${lang === 'hi' ? styles.langButtonActive : ''}`}
              aria-pressed={lang === 'hi'}
              onClick={() => setLang('hi')}
            >
              {copy.hindiOption}
            </button>
          </div>
        </div>

        {sample && (
          <p className={styles.sampleNote} lang={lang}>
            {copy.sampleNote} <Link to="/">{copy.sampleBack}</Link>
          </p>
        )}

        {!passData ? (
          <section className={styles.card} lang={lang} aria-live="polite">
            {loadState === 'loading' ? (
              <p>{copy.loadingPass}</p>
            ) : loadState === 'failed' ? (
              <>
                <p>{copy.loadFailed}</p>
                <button type="button" className={styles.audioButton} onClick={() => setLoadAttempt(n => n + 1)}>
                  {copy.retryPass}
                </button>
              </>
            ) : (
              <>
                <span className={`${styles.statusPill} ${styles.ended}`}>
                  {copy.statusLabels.UNAVAILABLE}
                </span>
                <p>{token ? copy.passUnavailable : copy.tokenMissing}</p>
              </>
            )}
          </section>
        ) : (
          <>
            {passData.recoveryRef && (
              <p className={styles.recoveryRef} lang={lang}>
                {lang === 'hi' ? 'छूटा हुआ राशन · विशेष वितरण' : 'Recovery pickup'} ·{' '}
                {passData.recoveryRef}
              </p>
            )}
            <PassTicket
              copy={copy}
              lang={lang}
              status={passData.status}
              grainGrams={passData.grainGrams}
              code={passData.pickupCode}
              place={
                lang === 'hi'
                  ? (passData.pickupSite.labelHi ?? passData.pickupSite.label)
                  : passData.pickupSite.label
              }
              instructions={
                lang === 'hi'
                  ? (passData.pickupSite.instructionsHi ?? passData.pickupSite.instructions)
                  : passData.pickupSite.instructions
              }
              hours={formatPickupWindow(passData.pickupWindow, lang)}
              receiptId={passData.receipt?.receiptId}
              collectedAt={passData.receipt && new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', {
                timeZone: passData.pickupWindow.timezone,
                dateStyle: 'long',
                timeStyle: 'short',
              }).format(new Date(passData.receipt.collectedAt))}
              closedMessage={lang === 'hi' ? passData.hindiText : passData.englishText}
              showWinterNote={isWaiting && isWinter(passData.pickupWindow.startsAt)}
            >
              <PassAudio key={passData.status} lang={lang} sample={sample} token={token} passData={passData} />
            </PassTicket>
          </>
        )}
      </main>
    </div>
  );
}

function PassAudio({ lang, sample, token, passData }: {
  lang: SupportedLanguage;
  sample: boolean;
  token: string;
  passData: FamilyPassResponse;
}) {
  const copy = FAMILY_PASS_COPY[lang];
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioFailed, setAudioFailed] = useState(false);
  const player = useRef<HTMLAudioElement>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const speaking = useRef(false);

  useEffect(() => () => {
    activeRequest.current?.abort();
    if (speaking.current) window.speechSynthesis.cancel();
  }, []);

  // The local copy has no Polly, so the browser's own Hindi voice reads the message instead.
  const handleAudioError = () => {
    setAudioUrl(null);
    const voice =
      getAuthMode() === 'local-demo'
        ? window.speechSynthesis?.getVoices().find((v) => v.lang.replace('_', '-') === 'hi-IN')
        : undefined;
    if (!voice) {
      setAudioFailed(true);
      return;
    }
    const speech = new SpeechSynthesisUtterance(passData.hindiText);
    speech.voice = voice;
    speech.lang = voice.lang;
    speech.rate = 0.9;
    speech.onend = () => { speaking.current = false; setAudioLoading(false); };
    speech.onerror = () => { speaking.current = false; setAudioLoading(false); setAudioFailed(true); };
    window.speechSynthesis.cancel();
    speaking.current = true;
    setAudioLoading(true);
    window.speechSynthesis.speak(speech);
  };

  const handleLoadAudio = async () => {
    if (sample) {
      setAudioFailed(false);
      setAudioUrl(SAMPLE_PASS_AUDIO);
      // Safari requires play() in the click handler, before React updates the UI.
      const audio = player.current;
      if (audio?.error) audio.load();
      void audio?.play().catch(() => {
        // The player still exposes a Play button if playback is blocked.
      });
      return;
    }
    if (!token) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setAudioLoading(true);
    setAudioFailed(false);
    try {
      const res = await apiFetch<FamilyAudioResponse>('/v1/family/audio', {
        method: 'POST',
        body: { token },
        signal: controller.signal,
      });
      const resolvedUrl = res.audioUrl.startsWith('/')
        ? `${getApiOrigin()}${res.audioUrl}`
        : res.audioUrl;
      if (!controller.signal.aborted) setAudioUrl(resolvedUrl);
    } catch {
      if (!controller.signal.aborted) setAudioFailed(true);
    } finally {
      if (!controller.signal.aborted) setAudioLoading(false);
    }
  };

  return (
    <section className={styles.audioPanel} aria-label={copy.audioHeading} lang={lang}>
      <audio
        ref={player}
        autoPlay={!sample}
        preload={sample ? 'none' : 'metadata'}
        src={sample ? SAMPLE_PASS_AUDIO : audioUrl ?? undefined}
        onError={handleAudioError}
      />
      {audioUrl && player.current && <PassAudioControls audio={player.current} lang={lang} />}
      {audioFailed && (
        <div className={styles.notice} role="status">
          {copy.audioErrorNotice}
        </div>
      )}
      {(!audioUrl || audioFailed) && (
        <button
          type="button"
          onClick={handleLoadAudio}
          disabled={audioLoading}
          className={styles.audioButton}
        >
          <Icon name="sound" />
          {audioLoading
            ? copy.loadingAudio
            : audioFailed
              ? copy.retryAudioButton
              : copy.playAudioButton}
        </button>
      )}
      {(passData.status === 'OPEN' || passData.status === 'UPCOMING') && (
        <details>
          <summary>{lang === 'hi' ? 'पूरे निर्देश पढ़ें' : 'Read full instructions'}</summary>
          <p>{lang === 'hi' ? passData.hindiText : passData.englishText}</p>
        </details>
      )}
    </section>
  );
}
