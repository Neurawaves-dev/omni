import { authStore, signOut } from '../session.ts';
import { useStore } from '../store.ts';
import { SignOutIcon } from './icons.tsx';
import { Popover } from './popover.tsx';

export function AccountMenu() {
  const { user } = useStore(authStore);
  if (user === null) return null;
  return (
    <Popover
      label="Account"
      buttonClass="btn btn-ghost account-button"
      button={
        <>
          <span class="avatar" aria-hidden="true">
            {user.username.slice(0, 1).toUpperCase()}
          </span>
          <span class="account-name">{user.username}</span>
          <span class="sr-only"> (account menu)</span>
        </>
      }
    >
      {() => (
        <div class="account-panel">
          <p class="pop-title">Signed in as</p>
          <p class="account-who">
            <strong>{user.username}</strong>
            <span class="chip">{user.role === 'owner' ? 'Owner' : 'Judge'}</span>
          </p>
          <button type="button" class="btn btn-ghost account-out" onClick={() => void signOut()}>
            <SignOutIcon />
            Sign out
          </button>
        </div>
      )}
    </Popover>
  );
}
