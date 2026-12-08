import type { ReactNode } from 'react';
import styles from './AsyncState.module.css';

interface Props {
  loading: boolean;
  error?: Error | null;
  onRetry?: () => void;
  /** Label used in messages, e.g. "shipments" */
  what: string;
  children: ReactNode;
}

/** Shows spinner on first load, an error with retry, or the children. */
export function AsyncState({ loading, error, onRetry, what, children }: Props) {
  if (error) {
    return (
      <div className={styles.error} role="alert">
        <p className={styles.title}>Couldn’t load {what}</p>
        <p className={styles.detail}>{error.message}</p>
        {onRetry && (
          <button type="button" className={styles.retry} onClick={onRetry}>
            Try again
          </button>
        )}
      </div>
    );
  }

  if (loading) {
    return (
      <div className={styles.loading} role="status" aria-live="polite">
        <span className={styles.spinner} aria-hidden="true" />
        Loading {what}…
      </div>
    );
  }

  return <>{children}</>;
}