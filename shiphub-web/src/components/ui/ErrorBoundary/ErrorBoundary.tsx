import { Component, type ErrorInfo, type ReactNode } from 'react';
import styles from './ErrorBoundary.module.css';

export interface ErrorFallbackProps {
  error: Error;
  resetErrorBoundary: () => void;
}

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode | ((props: ErrorFallbackProps) => ReactNode);
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
  onReset?: () => void;
  resetKeys?: unknown[];
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    error: null,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('Uncaught UI error:', error, errorInfo);
    this.props.onError?.(error, errorInfo);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    const { error } = this.state;
    const { resetKeys } = this.props;

    if (
      error &&
      resetKeys &&
      prevProps.resetKeys &&
      resetKeys.some((key, index) => !Object.is(key, prevProps.resetKeys?.[index]))
    ) {
      this.resetErrorBoundary();
    }
  }

  resetErrorBoundary = (): void => {
    this.props.onReset?.();
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    const { children, fallback } = this.props;

    if (error) {
      if (typeof fallback === 'function') {
        return fallback({
          error,
          resetErrorBoundary: this.resetErrorBoundary,
        });
      }

      if (fallback) {
        return fallback;
      }

      return (
        <DefaultErrorFallback
          error={error}
          resetErrorBoundary={this.resetErrorBoundary}
        />
      );
    }

    return children;
  }
}

function DefaultErrorFallback({ error, resetErrorBoundary }: Readonly<ErrorFallbackProps>) {
  return (
    <div role="alert" className={styles.container}>
      <h2 className={styles.title}>Something went wrong</h2>
      <p className={styles.description}>
        An unexpected error occurred while rendering this section.
      </p>

      {import.meta.env.DEV && (
        <pre className={styles.details}>{error.message}</pre>
      )}

      <div className={styles.actions}>
        <button
          type="button"
          onClick={resetErrorBoundary}
          className={styles.primaryButton}
        >
          Try again
        </button>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className={styles.secondaryButton}
        >
          Reload page
        </button>
      </div>
    </div>
  );
}
