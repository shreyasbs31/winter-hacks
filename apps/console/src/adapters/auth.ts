import type { StageConfig } from '@kohra/core/contracts';
import { Amplify } from 'aws-amplify';
import { confirmSignIn, fetchAuthSession, getCurrentUser, signIn, signOut } from 'aws-amplify/auth';
import { groupsFromIdToken, isAdminGroup, isConsoleGroup } from '../model/groups';

export interface AuthSession {
  readonly email: string;
  readonly idToken: string;
  readonly identityId: string | null;
  readonly groups: readonly string[];
  readonly admin: boolean;
  readonly local: boolean;
}

export type SignInResult =
  | { readonly kind: 'signed-in'; readonly session: AuthSession }
  | { readonly kind: 'new-password' }
  | { readonly kind: 'rejected'; readonly reason: string };

export interface AuthPort {
  configured(): boolean;
  restore(): Promise<AuthSession | null>;
  refresh(): Promise<AuthSession | null>;
  signIn(email: string, password: string): Promise<SignInResult>;
  confirmNewPassword(password: string): Promise<SignInResult>;
  signOut(): Promise<void>;
  localSession(): AuthSession;
}

function configureAmplify(stage: StageConfig): boolean {
  if (!stage.userPoolId || !stage.userPoolClientId) return false;
  if (stage.identityPoolId) {
    Amplify.configure({
      Auth: {
        Cognito: {
          userPoolId: stage.userPoolId,
          userPoolClientId: stage.userPoolClientId,
          identityPoolId: stage.identityPoolId,
          loginWith: { email: true },
        },
      },
    });
    return true;
  }
  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId: stage.userPoolId,
        userPoolClientId: stage.userPoolClientId,
        loginWith: { email: true },
      },
    },
  });
  return true;
}

async function sessionFromAmplify(): Promise<AuthSession | { rejected: string } | null> {
  try {
    const user = await getCurrentUser();
    const tokens = await fetchAuthSession();
    const idToken = tokens.tokens?.idToken?.toString();
    if (!idToken) return null;
    const groups = groupsFromIdToken(idToken);
    if (!isConsoleGroup(groups)) {
      await signOut();
      return { rejected: 'Driver identities cannot use the console.' };
    }
    return {
      email: user.signInDetails?.loginId ?? user.username,
      idToken,
      identityId: tokens.identityId ?? null,
      groups,
      admin: isAdminGroup(groups),
      local: false,
    };
  } catch {
    return null;
  }
}

export function createAuthAdapter(stage: StageConfig): AuthPort {
  const ready = configureAmplify(stage);
  return {
    configured: () => ready,
    async restore() {
      if (!ready) return null;
      const session = await sessionFromAmplify();
      if (!session || 'rejected' in session) return null;
      return session;
    },
    async refresh() {
      if (!ready) return null;
      const session = await sessionFromAmplify();
      if (!session || 'rejected' in session) return null;
      return session;
    },
    async signIn(email, password) {
      if (!ready) {
        return { kind: 'rejected', reason: 'Cognito user pool is not configured on this stage.' };
      }
      try {
        const result = await signIn({ username: email, password });
        if (result.nextStep.signInStep === 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED') {
          return { kind: 'new-password' };
        }
        if (!result.isSignedIn) {
          return {
            kind: 'rejected',
            reason: 'Sign-in needs another step that the console does not support.',
          };
        }
        const session = await sessionFromAmplify();
        if (!session)
          return { kind: 'rejected', reason: 'Signed in, but no session token was issued.' };
        if ('rejected' in session) return { kind: 'rejected', reason: session.rejected };
        return { kind: 'signed-in', session };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Sign-in failed.';
        return { kind: 'rejected', reason: message };
      }
    },
    async confirmNewPassword(password) {
      try {
        const result = await confirmSignIn({ challengeResponse: password });
        if (!result.isSignedIn) {
          return { kind: 'rejected', reason: 'Could not set the new password.' };
        }
        const session = await sessionFromAmplify();
        if (!session)
          return { kind: 'rejected', reason: 'Password set, but no session token was issued.' };
        if ('rejected' in session) return { kind: 'rejected', reason: session.rejected };
        return { kind: 'signed-in', session };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not set the new password.';
        return { kind: 'rejected', reason: message };
      }
    },
    async signOut() {
      if (!ready) return;
      await signOut().catch(() => undefined);
    },
    localSession() {
      return {
        email: 'local-broker',
        idToken: '',
        identityId: null,
        groups: ['admins'],
        admin: true,
        local: true,
      };
    },
  };
}
