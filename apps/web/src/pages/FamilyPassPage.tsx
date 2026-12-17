import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { FAMILY_PASS_COPY, type SupportedLanguage } from '../i18n/copy.js';
import styles from './FamilyPass.module.css';

export function FamilyPassPage() {
  const { hash } = useLocation();
  const [lang, setLang] = useState<SupportedLanguage>('en');
  const copy = FAMILY_PASS_COPY[lang];
  const hasToken = hash.length > 1;

  useEffect(() => {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="referrer"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'referrer';
      document.head.appendChild(meta);
    }
    meta.content = 'no-referrer';
  }, []);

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
          <span className={styles.statusPill}>{copy.placeholderStatus}</span>
          <p>{hasToken ? copy.tokenDetected : copy.tokenMissing}</p>
        </section>

        <section className={styles.card} aria-label="Pickup details" lang={lang}>
          <dl className={styles.detailsList}>
            <div>
              <dt className={styles.detailTerm}>{copy.quantityLabel}</dt>
              <dd className={styles.detailValue}>—</dd>
            </div>
            <div>
              <dt className={styles.detailTerm}>{copy.locationLabel}</dt>
              <dd className={styles.detailValue}>—</dd>
            </div>
            <div>
              <dt className={styles.detailTerm}>{copy.hoursLabel}</dt>
              <dd className={styles.detailValue}>—</dd>
            </div>
            <div>
              <dt className={styles.detailTerm}>{copy.codeLabel}</dt>
              <dd className={styles.codeValue}>---- ---- --</dd>
            </div>
          </dl>
        </section>

        <section className={styles.card} aria-labelledby="audio-heading" lang={lang}>
          <h2 id="audio-heading">{copy.audioHeading}</h2>
          <div className={styles.notice} role="status">
            {copy.audioUnavailableNotice}
          </div>
        </section>
      </main>
    </div>
  );
}
