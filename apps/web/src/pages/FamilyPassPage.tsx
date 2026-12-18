import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { FamilyPassStatus, PickupSite, PickupWindow } from '@poshanpass/domain';
import { formatPickupWindow } from '@poshanpass/domain/pickupWindow';
import { getAuthMode } from '../auth/staffAuth.js';
import { apiFetch, getApiOrigin } from '../api/client.js';
import { FAMILY_PASS_COPY, type SupportedLanguage } from '../i18n/copy.js';
import { WinterBackdrop } from '../components/WinterBackdrop.js';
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

function formatCode(code?: string): string {
  if (!code || code.length !== 10) return '---- ---- --';
  return `${code.slice(0, 4)} ${code.slice(4, 7)} ${code.slice(7, 10)}`;
}

const REFRESH_MS = 10_000;

export function FamilyPassPage({ sample = false }: { sample?: boolean }) {
  usePageTitle(sample ? 'Sample food pickup pass' : 'Food pickup pass');
  const { hash } = useLocation();
  const [lang, setLang] = useState<SupportedLanguage>('en');
  const [passData, setPassData] = useState<FamilyPassResponse | null>(
    sample ? SAMPLE_PASS : null,
  );
  const [loadingPass, setLoadingPass] = useState(false);

  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioFailed, setAudioFailed] = useState(false);

  const copy = FAMILY_PASS_COPY[lang];
  const token = !sample && hash.startsWith('#') && hash.length > 1 ? hash.slice(1) : '';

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
    setAudioUrl(null);
    setAudioFailed(false);

    if (sample) return;
    if (!token) {
      setPassData(null);
      return;
    }

    let cancelled = false;
    setLoadingPass(true);

    (async () => {
      try {
        const res = await apiFetch<FamilyPassResponse>('/v1/family/pass', {
          method: 'POST',
          body: { token },
        });
        if (!cancelled) {
          setPassData(res);
        }
      } catch {
        if (!cancelled) {
          setPassData(null);
        }
      } finally {
        if (!cancelled) {
          setLoadingPass(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token, sample]);

  // The local copy has no Polly, so the browser's own Hindi voice reads the message instead.
  const handleAudioError = () => {
    const voice =
      getAuthMode() === 'local-demo'
        ? window.speechSynthesis?.getVoices().find((v) => v.lang.replace('_', '-') === 'hi-IN')
        : undefined;
    if (!voice || !passData) {
      setAudioFailed(true);
      return;
    }
    const speech = new SpeechSynthesisUtterance(passData.hindiText);
    speech.voice = voice;
    speech.lang = voice.lang;
    speech.rate = 0.9;
    speech.onend = () => setAudioUrl(null);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(speech);
  };

  const handleLoadAudio = async () => {
    if (sample) {
      setAudioFailed(false);
      setAudioUrl(SAMPLE_PASS_AUDIO);
      return;
    }
    if (!token) return;
    setAudioLoading(true);
    setAudioFailed(false);
    try {
      const res = await apiFetch<FamilyAudioResponse>('/v1/family/audio', {
        method: 'POST',
        body: { token },
      });
      const resolvedUrl = res.audioUrl.startsWith('/')
        ? `${getApiOrigin()}${res.audioUrl}`
        : res.audioUrl;
      setAudioUrl(resolvedUrl);
    } catch {
      setAudioFailed(true);
    } finally {
      setAudioLoading(false);
    }
  };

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
      <WinterBackdrop fog={false} />
      <main className={styles.container} aria-labelledby="family-pass-title">
        <div className={styles.topBar}>
          <h1 id="family-pass-title" className={styles.title} lang={lang}>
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
            {loadingPass ? (
              <p>{copy.loadingPass}</p>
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
              <strong lang={lang}>
                {lang === 'hi' ? 'छूटा हुआ राशन · विशेष वितरण' : 'Recovery pickup'} · {passData.recoveryRef}
              </strong>
            )}
            <section className={styles.card} aria-labelledby="audio-heading" lang={lang}>
              <h2 id="audio-heading">{copy.audioHeading}</h2>
              {audioUrl && (
                <audio controls autoPlay src={audioUrl} onError={handleAudioError} />
              )}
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
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M4 9v6h4l5 4V5L8 9H4m12 0a4 4 0 0 1 0 6m2-9a8 8 0 0 1 0 12" />
                  </svg>
                  {audioLoading
                    ? copy.loadingAudio
                    : audioFailed
                      ? copy.retryAudioButton
                      : copy.playAudioButton}
                </button>
              )}
              <details>
                <summary>{lang === 'hi' ? 'पूरे निर्देश पढ़ें' : 'Read full instructions'}</summary>
                <p>{lang === 'hi' ? passData.hindiText : passData.englishText}</p>
              </details>
            </section>

            <PassTicket
              copy={copy}
              lang={lang}
              status={passData.status}
              grainGrams={passData.grainGrams}
              code={passData.pickupCode && formatCode(passData.pickupCode)}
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
              showWinterNote={isWaiting && isWinter(passData.pickupWindow.startsAt)}
            />
          </>
        )}
      </main>
    </div>
  );
}
