import { SignIn } from './pages/sign-in.tsx';
import { authStore } from './session.ts';
import { Shell } from './shell.tsx';
import { useStore } from './store.ts';

export function App() {
  const auth = useStore(authStore);
  if (auth.status === 'loading') {
    return (
      <div class="splash" role="status">
        <span class="spin" aria-hidden="true" />
        <span class="sr-only">Loading the studio…</span>
      </div>
    );
  }
  if (auth.status === 'out') return <SignIn notice={auth.notice} />;
  return <Shell />;
}
