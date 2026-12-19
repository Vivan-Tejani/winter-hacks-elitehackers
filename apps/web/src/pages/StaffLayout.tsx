import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { StaffRole } from '@poshanpass/domain';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { BackButton } from '../components/BackButton.js';
import {
  buildCognitoLogoutUrl,
  completeCognitoCallbackIfPresent,
  DEMO_STAFF_ACCOUNTS,
  getAuthMode,
  loadStaffSession,
  signInDemoStaff,
  signOutStaff,
  startCognitoLogin,
  type DemoAccountOption,
  type StaffSession,
} from '../auth/staffAuth.js';
import { Logo } from '../components/Logo.js';
import { Icon } from '../components/Icon.js';
import { WinterScene } from '../components/WinterScene.js';
import { SiteFooter } from '../components/SiteFooter.js';
import { ROLE_LABELS } from '../lib/format.js';
import styles from './StaffShell.module.css';

interface StaffAuthContextValue {
  session: StaffSession | null;
  signInDemo: (account: DemoAccountOption) => void;
  signOut: () => void;
  reviewTarget: { current: string | null };
}

const StaffAuthContext = createContext<StaffAuthContextValue | null>(null);

export function useStaffAuth(): StaffAuthContextValue {
  const ctx = useContext(StaffAuthContext);
  if (!ctx) {
    throw new Error('useStaffAuth must be used inside StaffLayout');
  }
  return ctx;
}

const ROLE_TASKS: Record<StaffRole, string> = {
  COORDINATOR:
    'Works at the school. Uploads the closure notice, plans the pickup and publishes the passes.',
  APPROVER: 'Works for the district. Checks both documents, then approves or returns the plan.',
  OPERATOR: 'Stands at the pickup counter. Checks each code and confirms the handover.',
};

export function StaffLayout() {
  const { pathname } = useLocation();
  const [session, setSession] = useState<StaffSession | null>(() => loadStaffSession());
  const [authError, setAuthError] = useState<string | null>(null);
  const reviewTarget = useRef<string | null>(null);
  const authMode = getAuthMode();

  useEffect(() => {
    if (authMode !== 'cognito') return;
    let cancelled = false;
    completeCognitoCallbackIfPresent()
      .then((newSession) => {
        if (!cancelled && newSession) {
          setSession(newSession);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setAuthError(err instanceof Error ? err.message : 'Cognito sign-in failed');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authMode]);

  const handleSignInDemo = (account: DemoAccountOption) => {
    setAuthError(null);
    setSession(signInDemoStaff(account));
  };

  const handleSignOut = () => {
    reviewTarget.current = null;
    signOutStaff();
    setSession(null);
    if (authMode === 'cognito') {
      window.location.assign(buildCognitoLogoutUrl());
    }
  };

  return (
    <StaffAuthContext.Provider
      value={{ session, reviewTarget, signInDemo: handleSignInDemo, signOut: handleSignOut }}
    >
      <div className={`${styles.shell} ${session ? '' : styles.dusk}`}>
        <a href="#main" className={styles.skipLink}>
          Skip to main content
        </a>

        <header className={styles.header}>
          <div className={styles.headerInner}>
            <Link to="/staff" className={styles.brand}>
              <Logo />
              PoshanPass
            </Link>
            {session && (
              <span className={styles.roleTag} data-testid="signed-in-role">
                {ROLE_LABELS[session.role]}
              </span>
            )}
            {session && (
              <nav
                className={session.role === 'COORDINATOR' ? styles.coordinatorNav : styles.nav}
                aria-label="Staff navigation"
              >
                <NavLink end to="/staff" className={styles.navLink ?? ''}>
                  Campaigns
                </NavLink>
                {session.role === 'COORDINATOR' && (
                  <>
                    <NavLink to="/staff/follow-ups" className={styles.navLink ?? ''}>
                      Missed pickups
                    </NavLink>
                    <NavLink to="/staff/notices/new" className={styles.navLink ?? ''}>
                      New notice
                    </NavLink>
                  </>
                )}
                <button type="button" onClick={handleSignOut} className={styles.navLink}>
                  Sign out
                </button>
              </nav>
            )}
          </div>
        </header>
        <main id="main" tabIndex={-1} className={styles.main}>
          {!session && <WinterScene />}
          <div className={`${styles.nav} ${styles.backRow}`}>
            <BackButton fallback={/^\/staff\/?$/.test(pathname) ? '/' : '/staff'} />
            <Link to="/" className={`${styles.buttonSecondary} ${styles.backHome}`}>
              Back to home
            </Link>
          </div>
          {authError && (
            <div className={styles.errorBox} role="alert">
              {authError}
            </div>
          )}
          {session ? (
            <Outlet key={session.cognitoSub + ':' + session.role} />
          ) : authMode === 'local-demo' ? (
            <section className={styles.stack} aria-labelledby="staff-signin-heading">
              <div>
                <h1 id="staff-signin-heading">Sign in</h1>
                <p className={styles.muted}>
                  Three people share each distribution, so no one can approve and hand out food
                  alone.
                </p>
              </div>
              <div className={styles.roleGrid}>
                {DEMO_STAFF_ACCOUNTS.map((account) => (
                  <button
                    key={account.cognitoSub}
                    type="button"
                    className={styles.roleCard}
                    onClick={() => handleSignInDemo(account)}
                  >
                    <Icon name={account.role} />
                    <strong>
                      Sign in as {ROLE_LABELS[account.role]}
                      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
                        <path
                          d="M4 10h11M10.5 5.5 15 10l-4.5 4.5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </strong>
                    <span className={styles.muted}>{ROLE_TASKS[account.role]}</span>
                  </button>
                ))}
              </div>
            </section>
          ) : (
            <section
              className={`${styles.card} ${styles.cardStack}`}
              aria-labelledby="staff-cognito-heading"
            >
              <h1 id="staff-cognito-heading">Staff sign-in</h1>
              <p className={styles.muted}>Use the account your administrator gave you.</p>
              <button
                type="button"
                className={styles.buttonPrimary}
                onClick={() => {
                  startCognitoLogin().catch((err) =>
                    setAuthError(err instanceof Error ? err.message : 'Unable to start login'),
                  );
                }}
              >
                Sign in
              </button>
            </section>
          )}
        </main>

        <SiteFooter />
      </div>
    </StaffAuthContext.Provider>
  );
}
