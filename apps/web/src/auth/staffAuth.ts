import type { StaffRole } from '@poshanpass/domain';

export interface StaffSession {
  cognitoSub: string;
  role: StaffRole;
  displayLabel: string;
  token: string;
}

export interface DemoAccountOption {
  cognitoSub: string;
  role: StaffRole;
  displayLabel: string;
  schoolId: string;
}

export const DEMO_STAFF_ACCOUNTS: readonly DemoAccountOption[] = [
  {
    cognitoSub: 'demo-sub-coordinator-01',
    role: 'COORDINATOR',
    displayLabel: 'Demo School Coordinator (Fictional)',
    schoolId: 'school-demo-01',
  },
  {
    cognitoSub: 'demo-sub-approver-01',
    role: 'APPROVER',
    displayLabel: 'Demo District Approver (Fictional)',
    schoolId: 'school-demo-01',
  },
  {
    cognitoSub: 'demo-sub-operator-01',
    role: 'OPERATOR',
    displayLabel: 'Demo Pickup Operator (Fictional)',
    schoolId: 'school-demo-01',
  },
];

const SESSION_STORAGE_KEY = 'poshanpass.staff.session';

export function getAuthMode(): 'cognito' | 'local-demo' {
  return import.meta.env.VITE_AUTH_MODE === 'cognito' ? 'cognito' : 'local-demo';
}

export function loadStaffSession(): StaffSession | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<StaffSession>;
    if (
      typeof parsed.cognitoSub === 'string' &&
      typeof parsed.role === 'string' &&
      typeof parsed.displayLabel === 'string' &&
      typeof parsed.token === 'string'
    ) {
      return parsed as StaffSession;
    }
    return null;
  } catch {
    return null;
  }
}

export function signInDemoStaff(account: DemoAccountOption): StaffSession {
  if (getAuthMode() !== 'local-demo') {
    throw new Error('Demo sign-in is disabled when Cognito auth mode is active.');
  }
  const session: StaffSession = {
    cognitoSub: account.cognitoSub,
    role: account.role,
    displayLabel: account.displayLabel,
    token: `dev:${account.cognitoSub}`,
  };
  window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  return session;
}

export function signOutStaff(): void {
  window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
}

export function buildCognitoAuthorizeUrl(codeChallenge: string, state: string): string {
  const domain = import.meta.env.VITE_COGNITO_DOMAIN;
  const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID;
  if (!domain || !clientId) {
    throw new Error('Missing VITE_COGNITO_DOMAIN or VITE_COGNITO_CLIENT_ID configuration.');
  }
  const redirectUri = `${window.location.origin}/staff`;
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    scope: 'openid profile email poshanpass-api/staff',
    redirect_uri: redirectUri,
    code_challenge_method: 'S256',
    code_challenge: codeChallenge,
    state,
  });
  return `${domain}/oauth2/authorize?${params.toString()}`;
}
