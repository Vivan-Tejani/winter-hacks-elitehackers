import type { StaffAssignment, StaffRole } from '@poshanpass/domain';
import { apiFetch } from '../api/client.js';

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
const PKCE_VERIFIER_KEY = 'poshanpass.cognito.pkce_verifier';
const PKCE_STATE_KEY = 'poshanpass.cognito.oauth_state';

export function getAuthMode(): 'cognito' | 'local-demo' {
  return import.meta.env.VITE_AUTH_MODE === 'cognito' ? 'cognito' : 'local-demo';
}

export function loadStaffSession(): StaffSession | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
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
  window.sessionStorage.removeItem(PKCE_VERIFIER_KEY);
  window.sessionStorage.removeItem(PKCE_STATE_KEY);
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function generatePkcePair(): Promise<{ verifier: string; challenge: string }> {
  const randomBytes = new Uint8Array(32);
  window.crypto.getRandomValues(randomBytes);
  const verifier = toBase64Url(randomBytes);
  const digest = await window.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier),
  );
  const challenge = toBase64Url(new Uint8Array(digest));
  return { verifier, challenge };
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

export function buildCognitoLogoutUrl(): string {
  const domain = import.meta.env.VITE_COGNITO_DOMAIN;
  const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID;
  if (!domain || !clientId) {
    throw new Error('Missing VITE_COGNITO_DOMAIN or VITE_COGNITO_CLIENT_ID configuration.');
  }
  const logoutUri = `${window.location.origin}/staff`;
  const params = new URLSearchParams({
    client_id: clientId,
    logout_uri: logoutUri,
  });
  return `${domain}/logout?${params.toString()}`;
}

export async function startCognitoLogin(): Promise<void> {
  const { verifier, challenge } = await generatePkcePair();
  const stateBytes = new Uint8Array(16);
  window.crypto.getRandomValues(stateBytes);
  const state = toBase64Url(stateBytes);

  window.sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
  window.sessionStorage.setItem(PKCE_STATE_KEY, state);
  window.location.assign(buildCognitoAuthorizeUrl(challenge, state));
}

export async function completeCognitoCallbackIfPresent(): Promise<StaffSession | null> {
  if (getAuthMode() !== 'cognito') {
    return null;
  }

  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const returnedState = params.get('state');
  if (!code || !returnedState) {
    return null;
  }

  const expectedState = window.sessionStorage.getItem(PKCE_STATE_KEY);
  const verifier = window.sessionStorage.getItem(PKCE_VERIFIER_KEY);
  window.sessionStorage.removeItem(PKCE_STATE_KEY);
  window.sessionStorage.removeItem(PKCE_VERIFIER_KEY);

  if (!expectedState || expectedState !== returnedState || !verifier) {
    throw new Error('Invalid or expired OAuth PKCE login state.');
  }

  const domain = import.meta.env.VITE_COGNITO_DOMAIN;
  const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID;
  if (!domain || !clientId) {
    throw new Error('Missing VITE_COGNITO_DOMAIN or VITE_COGNITO_CLIENT_ID configuration.');
  }

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    code,
    redirect_uri: `${window.location.origin}/staff`,
    code_verifier: verifier,
  });

  const tokenRes = await fetch(`${domain}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!tokenRes.ok) {
    throw new Error(`Cognito token exchange failed (${tokenRes.status}).`);
  }

  const tokenJson = (await tokenRes.json()) as { access_token?: string };
  if (!tokenJson.access_token) {
    throw new Error('Cognito token response did not contain an access_token.');
  }

  const me = await apiFetch<{ staff: StaffAssignment }>('/v1/me', {
    token: tokenJson.access_token,
  });

  const session: StaffSession = {
    cognitoSub: me.staff.cognitoSub,
    role: me.staff.role,
    displayLabel: me.staff.displayRoleLabel,
    token: tokenJson.access_token,
  };
  window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  window.history.replaceState({}, document.title, window.location.pathname);
  return session;
}
