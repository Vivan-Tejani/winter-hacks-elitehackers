import { Link } from 'react-router-dom';
import { BackButton } from '../components/BackButton.js';
import { formatPickupWindow } from '@poshanpass/domain/pickupWindow';
import { Logo } from '../components/Logo.js';
import { Icon } from '../components/Icon.js';
import { Fog } from '../components/Fog.js';
import { WinterScene } from '../components/WinterScene.js';
import { SiteFooter } from '../components/SiteFooter.js';
import { PassTicket } from '../components/PassTicket.js';
import { SAMPLE_PASS } from './samplePass.js';
import { FAMILY_PASS_COPY } from '../i18n/copy.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import styles from './Home.module.css';
import staffStyles from './StaffShell.module.css';

const FLOW = [
  [
    'Upload',
    'The school uploads the closure notice and checks the dates and classes suggested by the reader.',
    'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6',
  ],
  [
    'Approve',
    'A district officer checks the separate distribution order and approves the quantities.',
    'M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2.2 2.2L15.5 10',
  ],
  [
    'Share',
    'Once stock is verified, the school shares a bilingual pass with pickup details and Hindi audio.',
    'M8 2.5h8a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 20V4A1.5 1.5 0 0 1 8 2.5zM9.5 8h5M9.5 11.5h5M11 18h2',
  ],
  [
    'Collect',
    'The counter checks a one-time code. The school can reconcile what was handed out and follow up on missed pickups.',
    'M8 4h8l-2 4c4 2 5 6 5 9 0 3-2 4-4 4H9c-2 0-4-1-4-4 0-3 1-7 5-9zM10 8h4M12 18v-5M12 15l-2.5-1.5M12 15l2.5-1.5',
  ],
] as const;

const SERVICES = [
  ['Textract and Bedrock', 'Read the closure notice and suggest its dates and classes'],
  ['Polly', 'Speaks the pickup details in Hindi'],
  ['DynamoDB', 'Publishes all passes together and counts each pickup once'],
  ['Cognito', 'Signs in staff, with a separate role for each person'],
  ['Lambda and API Gateway', 'Run the app without servers to look after'],
  ['S3 and CloudFront', 'Keep documents private and deliver the app'],
] as const;

export function HomePage() {
  usePageTitle('Winter food pickup passes');
  return (
    <>
      <main>
        <div className={styles.hero}>
          <WinterScene />
          <div className={styles.heroInner}>
            <BackButton />
            <p className={styles.brand}>
              <Logo /> PoshanPass{' '}
              <span className={styles.hindi} lang="hi">
                पोषण पास
              </span>
            </p>
            <div className={styles.heroGrid}>
              <div>
                <h1>
                  Cold wave closes
                  <br /> the school.{' '}
                  <em>
                    The grain
                    <br /> still gets home.
                  </em>
                </h1>
                <p className={styles.lead}>
                  When a winter closure interrupts school meals, PoshanPass helps staff organise
                  approved foodgrain pickups. Families get a pass in English and Hindi with pickup
                  details, a one-time code and Hindi audio.
                </p>
                <div className={styles.actions}>
                  <Link to="/pass/sample" className={staffStyles.buttonPrimary}>
                    Try a sample pass <Icon name="arrow" />
                  </Link>
                  <Link to="/staff" className={staffStyles.buttonSecondary}>
                    <Icon name="person" /> Staff sign-in
                  </Link>
                </div>
              </div>
              <div className={styles.sample}>
                <p>Sample family pass</p>
                <PassTicket
                  copy={FAMILY_PASS_COPY.hi}
                  lang="hi"
                  compact
                  status={SAMPLE_PASS.status}
                  grainGrams={SAMPLE_PASS.grainGrams}
                  code={SAMPLE_PASS.pickupCode}
                  place={SAMPLE_PASS.pickupSite.labelHi}
                  instructions="कृपया थैला साथ लाएं।"
                  hours={formatPickupWindow(SAMPLE_PASS.pickupWindow, 'hi')}
                />
              </div>
            </div>
          </div>
        </div>

        <section className={`${styles.section} ${styles.why}`} aria-labelledby="why-heading">
          <h2 id="why-heading">When fog shuts the school, the midday meal stops too</h2>
          <div>
            <p>
              India's free school meal reaches{' '}
              <a href="https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/sep/doc2025918640501.pdf">
                about 11.8 crore children
              </a>
              . Every winter, cold waves and dense fog close schools across the northern plains, and
              the children who count on that meal go without.
            </p>
            <p>
              In January 2026, the Times of India reported on Ludhiana children left without school
              meals when the winter holidays were extended.{' '}
              <a href="https://timesofindia.indiatimes.com/city/ludhiana/winter-school-holiday-extension-leaves-neediest-students-hungry/articleshow/126458017.cms">
                Read the report
              </a>
            </p>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="flow-heading">
          <h2 id="flow-heading">From notice to pickup</h2>
          <ol className={styles.flow}>
            {FLOW.map(([title, text, icon]) => (
              <li key={title}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={icon} />
                </svg>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className={styles.night} aria-labelledby="aws-heading">
          <Fog />
          <div className={styles.section}>
            <h2 id="aws-heading">Built on AWS</h2>
            <dl className={styles.services}>
              {SERVICES.map(([name, job]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{job}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
