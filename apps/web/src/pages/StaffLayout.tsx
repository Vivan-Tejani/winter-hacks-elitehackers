import { createContext, useContext, useEffect, useState } from 'react';
import { Link, Outlet } from 'react-router-dom';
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
import styles from './StaffShell.module.css';

interface StaffAuthContextValue {
  session: StaffSession | null;
  signInDemo: (account: DemoAccountOption) => void;
  signOut: () => void;
}

const StaffAuthContext = createContext<StaffAuthContextValue | null>(null);

export function useStaffAuth(): StaffAuthContextValue {
  const ctx = useContext(StaffAuthContext);
  if (!ctx) {
    throw new Error('useStaffAuth must be used inside StaffLayout');
  }
  return ctx;
}

export function StaffLayout() {
  const [session, setSession] = useState<StaffSession | null>(() => loadStaffSession());
  const [authError, setAuthError] = useState<string | null>(null);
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
    signOutStaff();
    setSession(null);
    if (authMode === 'cognito') {
      window.location.assign(buildCognitoLogoutUrl());
    }
  };

  return (
    <StaffAuthContext.Provider
      value={{ session, signInDemo: handleSignInDemo, signOut: handleSignOut }}
    >
      <div className={styles.shell}>
        <header className={styles.header}>
          <div className={styles.headerInner}>
            <Link to="/staff" className={styles.brand}>
              PoshanPass Staff Workspace
            </Link>
            <nav className={styles.nav} aria-label="Staff navigation">
              <Link to="/staff" className={styles.navLink}>
                Campaigns
              </Link>
              {(!session || session.role === 'COORDINATOR') && (
                <Link to="/staff/notices/new" className={styles.navLink}>
                  New notice
                </Link>
              )}
              <Link to="/staff/campaigns/demo-campaign" className={styles.navLink}>
                Sample campaign
              </Link>
              {(!session || session.role === 'OPERATOR') && (
                <Link to="/staff/campaigns/demo-campaign/pickup" className={styles.navLink}>
                  Pickup station
                </Link>
              )}
            </nav>
            {session && (
              <div className={styles.nav}>
                <span className={styles.badge} data-testid="signed-in-role">
                  {session.role}
                </span>
                <button type="button" onClick={handleSignOut} className={styles.navLink}>
                  Sign out
                </button>
              </div>
            )}
          </div>
        </header>
        <main className={styles.main}>
          {authError && (
            <div className={styles.errorBox} role="alert">
              {authError}
            </div>
          )}
          {!session && authMode === 'local-demo' ? (
            <section className={styles.card} aria-labelledby="staff-signin-heading">
              <span className={styles.badge}>Local Demo Auth</span>
              <h1 id="staff-signin-heading">Sign in with a synthetic staff role</h1>
              <p className={styles.muted}>
                Select one of the three scoped demo roles. Live Cognito Managed Login activates
                when AWS deployment parameters are configured.
              </p>
              <div className={styles.nav}>
                {DEMO_STAFF_ACCOUNTS.map((account) => (
                  <button
                    key={account.cognitoSub}
                    type="button"
                    className={styles.navLink}
                    onClick={() => handleSignInDemo(account)}
                  >
                    Sign in as {account.role}
                  </button>
                ))}
              </div>
            </section>
          ) : !session ? (
            <section className={styles.card} aria-labelledby="staff-cognito-heading">
              <span className={styles.badge}>Cognito Auth</span>
              <h1 id="staff-cognito-heading">Staff sign-in required</h1>
              <p className={styles.muted}>
                Staff access requires signing in via Amazon Cognito Managed Login.
              </p>
              <button
                type="button"
                className={styles.buttonPrimary}
                onClick={() => {
                  startCognitoLogin().catch((err) =>
                    setAuthError(err instanceof Error ? err.message : 'Unable to start login'),
                  );
                }}
              >
                Sign in with Cognito
              </button>
            </section>
          ) : null}
          <Outlet />
        </main>
      </div>
    </StaffAuthContext.Provider>
  );
}
