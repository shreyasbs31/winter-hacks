import { useState, type FormEvent } from 'react';
import type { AuthPort, AuthSession } from '../adapters/auth';

export function SignInPage({
  auth,
  brokerAvailable,
  onSignedIn,
}: {
  readonly auth: AuthPort;
  readonly brokerAvailable: boolean;
  readonly onSignedIn: (session: AuthSession) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [needsNewPassword, setNeedsNewPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const configured = auth.configured();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = needsNewPassword
      ? await auth.confirmNewPassword(newPassword)
      : await auth.signIn(email, password);
    setBusy(false);
    if (result.kind === 'new-password') {
      setNeedsNewPassword(true);
      return;
    }
    if (result.kind === 'rejected') {
      setError(result.reason);
      return;
    }
    onSignedIn(result.session);
  }

  return (
    <main className="sign-in">
      <section className="card">
        <p className="eyebrow">KOHRA</p>
        <h1>Responder Console</h1>
        {!configured && (
          <p className="empty" role="status">
            Cognito user pool is not configured on this stage. Sign-in needs `userPoolId` and
            `userPoolClientId` in the stage file.
          </p>
        )}
        {configured && (
          <form onSubmit={(event) => void submit(event)}>
            {!needsNewPassword && (
              <>
                <label>
                  Email
                  <input
                    type="email"
                    autoComplete="username"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                  />
                </label>
                <label>
                  Password
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                  />
                </label>
              </>
            )}
            {needsNewPassword && (
              <label>
                New password
                <input
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  required
                />
              </label>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" disabled={busy}>
              {needsNewPassword ? 'Set password' : 'Sign in'}
            </button>
          </form>
        )}
        {brokerAvailable && !configured && (
          <button
            type="button"
            className="secondary"
            onClick={() => onSignedIn(auth.localSession())}
          >
            Continue on local broker
          </button>
        )}
        <p className="fine">
          Accounts are created by an admin. Driver identities cannot use the console.
        </p>
        <p className="fine">© OpenStreetMap contributors</p>
      </section>
    </main>
  );
}
