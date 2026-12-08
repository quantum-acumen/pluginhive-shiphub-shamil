import type { ButtonHTMLAttributes } from 'react';
import styles from './Button.module.css';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'outline' | 'link';
  size?: 'sm' | 'md';
  /** Disables the button and shows `loadingText` (if given) while a request is running */
  loading?: boolean;
  loadingText?: string;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  loadingText,
  type = 'button', // never submit a form by accident
  className,
  disabled,
  children,
  ...rest
}: Readonly<ButtonProps>) {
  const classes = [styles.button, styles[variant], styles[size], className].filter(Boolean).join(' ');

  return (
    <button
        type={type}
        className={classes}
        aria-disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...rest}
    >
        {loading && loadingText ? loadingText : children}
    </button>
  );
}