import { useState } from 'preact/hooks';
import { signIn } from '../session.ts';

export function SignIn({ notice }: { notice: 'expired' | 'signed-out' | null }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: Event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    setBusy(true);
    setError('');
    try {
      await signIn(String(form.get('username') ?? ''), String(form.get('password') ?? ''));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main id="main" class="signin">
      <form class="card" onSubmit={submit}>
        <h1>Sign in to Omni studio</h1>
        {notice !== null && <p class="muted">{notice === 'expired' ? 'Your session ended.' : 'You are signed out.'}</p>}
        <div class="field">
          <label for="username">Username</label>
          <input id="username" name="username" class="input" autocomplete="username" required />
        </div>
        <div class="field">
          <label for="password">Password</label>
          <input id="password" name="password" type="password" class="input" autocomplete="current-password" required />
        </div>
        {error !== '' && <p role="alert">{error}</p>}
        <button type="submit" class="btn btn-primary" disabled={busy}>
          Sign in
        </button>
      </form>
    </main>
  );
}
