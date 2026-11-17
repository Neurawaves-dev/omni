import { Mark } from './components/icons.tsx';
import { ThemeMenu } from './components/theme-menu.tsx';
import { authStore, signOut } from './session.ts';
import { useStore } from './store.ts';

export function Shell() {
  const { user } = useStore(authStore);
  return (
    <>
      <header class="topbar">
        <div class="brand">
          <Mark />
          <span class="display">Omni</span>
        </div>
        <ThemeMenu />
      </header>
      <main id="main" class="page">
        <h1>Welcome, {user?.username}</h1>
        <p class="muted">The live lesson page arrives in the next steps of this build.</p>
        <button type="button" class="btn" onClick={() => void signOut()}>
          Sign out
        </button>
      </main>
    </>
  );
}
