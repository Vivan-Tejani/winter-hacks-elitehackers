import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import type { FamilyPassStatus, PickupSite, PickupWindow } from '@poshanpass/domain';
import { apiFetch, getApiOrigin } from '../api/client.js';
import { FAMILY_PASS_COPY, type SupportedLanguage } from '../i18n/copy.js';
import styles from './FamilyPass.module.css';

interface FamilyPassResponse {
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

function formatWindowLocal(window: PickupWindow, lang: SupportedLanguage): string {
  const locale = lang === 'hi' ? 'hi-IN' : 'en-IN';
  const start = new Date(window.startsAt);
  const end = new Date(window.endsAt);
  const dateFmt = new Intl.DateTimeFormat(locale, {
    timeZone: window.timezone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const timeFmt = new Intl.DateTimeFormat(locale, {
    timeZone: window.timezone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return `${dateFmt.format(start)}, ${timeFmt.format(start)}–${timeFmt.format(end)} IST`;
}

export function FamilyPassPage() {
  const { hash } = useLocation();
  const [lang, setLang] = useState<SupportedLanguage>('en');
  const [passData, setPassData] = useState<FamilyPassResponse | null>(null);
  const [loadingPass, setLoadingPass] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);

  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioFailed, setAudioFailed] = useState(false);

  const copy = FAMILY_PASS_COPY[lang];
  const token = hash.startsWith('#') && hash.length > 1 ? hash.slice(1) : '';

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

    if (!token) {
      setPassData(null);
      setPassError(null);
      return;
    }

    let cancelled = false;
    setLoadingPass(true);
    setPassError(null);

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
          setPassError('UNAVAILABLE');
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
  }, [token]);

  const handleLoadAudio = async () => {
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

  return (
    <div className={styles.page}>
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

        <section className={styles.card} aria-labelledby="pass-status-heading" lang={lang}>
          <h2 id="pass-status-heading" className="sr-only">
            {copy.statusHeading}
          </h2>
          {!token ? (
            <>
              <span className={styles.statusPill}>{copy.statusLabels.UNAVAILABLE}</span>
              <p>{copy.tokenMissing}</p>
            </>
          ) : loadingPass ? (
            <p>{copy.loadingPass}</p>
          ) : passError || !passData ? (
            <>
              <span className={styles.statusPill}>{copy.statusLabels.UNAVAILABLE}</span>
              <p>{copy.passUnavailable}</p>
            </>
          ) : (
            <>
              <span className={styles.statusPill}>{copy.statusLabels[passData.status]}</span>
              <p>{lang === 'hi' ? passData.hindiText : passData.englishText}</p>
            </>
          )}
        </section>

        {passData && (
          <>
            <section className={styles.card} aria-label="Pickup details" lang={lang}>
              <dl className={styles.detailsList}>
                <div>
                  <dt className={styles.detailTerm}>{copy.quantityLabel}</dt>
                  <dd className={styles.detailValue}>{passData.grainGrams} g</dd>
                </div>
                <div>
                  <dt className={styles.detailTerm}>{copy.locationLabel}</dt>
                  <dd className={styles.detailValue}>
                    {passData.pickupSite.label} —{' '}
                    {lang === 'hi'
                      ? (passData.pickupSite.instructionsHi ?? passData.pickupSite.instructions)
                      : passData.pickupSite.instructions}
                  </dd>
                </div>
                <div>
                  <dt className={styles.detailTerm}>{copy.hoursLabel}</dt>
                  <dd className={styles.detailValue}>
                    {formatWindowLocal(passData.pickupWindow, lang)}
                  </dd>
                </div>
                {passData.pickupCode && (
                  <div>
                    <dt className={styles.detailTerm}>{copy.codeLabel}</dt>
                    <dd className={styles.codeValue}>{formatCode(passData.pickupCode)}</dd>
                  </div>
                )}
                {passData.receipt && (
                  <div>
                    <dt className={styles.detailTerm}>{copy.receiptLabel}</dt>
                    <dd className={styles.detailValue}>
                      {passData.receipt.receiptId} · {passData.receipt.grainGrams} g
                    </dd>
                  </div>
                )}
              </dl>
            </section>

            <section className={styles.card} aria-labelledby="audio-heading" lang={lang}>
              <h2 id="audio-heading">{copy.audioHeading}</h2>
              {audioUrl && (
                <audio
                  controls
                  src={audioUrl}
                  onError={() => setAudioFailed(true)}
                  style={{ width: '100%', marginBottom: '0.75rem' }}
                />
              )}
              {audioFailed && (
                <div className={styles.notice} role="status">
                  {copy.audioErrorNotice}
                </div>
              )}
              <button
                type="button"
                onClick={handleLoadAudio}
                disabled={audioLoading}
                className={`${styles.langButton} ${styles.langButtonActive}`}
              >
                {audioLoading
                  ? copy.loadingAudio
                  : audioFailed
                    ? copy.retryAudioButton
                    : copy.playAudioButton}
              </button>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
