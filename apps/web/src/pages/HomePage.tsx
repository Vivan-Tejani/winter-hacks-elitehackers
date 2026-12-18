import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo.js';
import { WinterScene } from '../components/WinterScene.js';
import { SiteFooter } from '../components/SiteFooter.js';
import { PassTicket } from '../components/PassTicket.js';
import { FAMILY_PASS_COPY } from '../i18n/copy.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import styles from './Home.module.css';
import staffStyles from './StaffShell.module.css';

const FLOW = [
  ['Upload', 'The school uploads its closure notice. The app reads it in English or Hindi.'],
  ['Approve', 'A district officer checks a separate approval order and signs off the plan.'],
  ['Share', 'Each family gets a pass with the amount, place, time and a code, read aloud in Hindi.'],
  ['Collect', 'The counter confirms each handover once. The school sees every gram accounted for.'],
] as const;

const SERVICES = [
  ['Textract', 'Reads the closure notice and suggests its dates and classes'],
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
          <p className={styles.brand}>
            <Logo /> PoshanPass
          </p>
          <div className={styles.heroGrid}>
            <div>
              <h1>Cold wave closes the school. The grain still gets home.</h1>
              <p className={styles.lead}>
                When winter shuts a school, children miss the meal they count on. PoshanPass turns an
                approved food distribution into a pickup pass every family can read, hear and use.
              </p>
              <Link to="/staff" className={staffStyles.buttonPrimary}>
                Open the app
              </Link>
            </div>
            <div className={styles.sample}>
              <p>What a family sees</p>
              <PassTicket
                copy={FAMILY_PASS_COPY.hi}
                lang="hi"
                status="OPEN"
                grainGrams={300}
                code="0123 456 789"
                place="विद्यालय का मुख्य हॉल"
                instructions="काउंटर 1 पर यह कोड दिखाएं। कृपया थैला साथ लाएं।"
                hours="19 दिसंबर, सुबह 9 से दोपहर 1 बजे तक"
                showWinterNote
              />
            </div>
          </div>
        </div>
      </div>

      <section className={`${styles.section} ${styles.why}`} aria-labelledby="why-heading">
        <h2 id="why-heading">When fog shuts the school, the midday meal stops too</h2>
        <div>
          <p>
            Every winter, cold waves and dense fog close schools across the northern plains. The
            children who count on that meal go without.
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
          {FLOW.map(([title, text]) => (
            <li key={title}>
              <h3>{title}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className={styles.section} aria-labelledby="aws-heading">
        <h2 id="aws-heading">Built on AWS</h2>
        <dl className={styles.services}>
          {SERVICES.map(([name, job]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{job}</dd>
            </div>
          ))}
        </dl>
      </section>
    </main>
    <SiteFooter />
    </>
  );
}
