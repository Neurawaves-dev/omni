/** A message that needs attention: a bar for the kind, a title, a sentence, and optional actions. */
import type { ComponentChildren } from 'preact';
import { AlertIcon, InfoIcon } from './icons.tsx';

type NoticeProps = {
  kind: 'error' | 'warn' | 'info';
  title: string;
  children?: ComponentChildren;
  actions?: ComponentChildren;
  /** Errors interrupt a screen reader (alert); the rest wait their turn (status). */
  id?: string;
};

export function Notice({ kind, title, children, actions, id }: NoticeProps) {
  return (
    <div class="notice" data-kind={kind} role={kind === 'info' ? 'status' : 'alert'} id={id}>
      <span class="notice-icon">{kind === 'info' ? <InfoIcon /> : <AlertIcon />}</span>
      <div class="notice-body">
        <p class="notice-title">
          <bdi>{title}</bdi>
        </p>
        {children !== undefined && (
          <p>
            <bdi>{children}</bdi>
          </p>
        )}
        {actions !== undefined && <div class="notice-actions">{actions}</div>}
      </div>
    </div>
  );
}
