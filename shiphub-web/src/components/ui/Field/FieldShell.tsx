import type { ReactNode } from 'react';
import styles from './Field.module.css';

interface FieldShellProps {
    id: string;
    label: string;
    /** Keep the label for screen readers only (e.g. toolbar filters) */
    hideLabel?: boolean;
    /** Helper text shown under the field (hidden while there is an error) */
    hint?: string;
    /** Validation message shown under the field */
    error?: string;
    className?: string;
    children: ReactNode;
    counter?: { length: number; max: number };
}

export function FieldShell({
  id, label, hideLabel = false, hint, error, className, children, counter
}: Readonly<FieldShellProps>) {
    const nearLimit = counter && counter.length >= counter.max * 0.9;
    const atLimit = counter && counter.length >= counter.max;
    return (
        <div className={[styles.field, className].filter(Boolean).join(' ')}>
            <label htmlFor={id} className={hideLabel ? styles.srOnly : styles.label}>
                {label}
            </label>
            {children}

            {counter && (
            <>
                <span
                className={`${styles.counter} ${nearLimit ? styles.counterWarn : ""} ${atLimit ? styles.counterMax : ""}`}
                aria-hidden="true"
                >
                {counter.length} / {counter.max}
                </span>

                {/* announced only near the limit, not on every keystroke */}
                <span role="status" className={styles.visuallyHidden}>
                {atLimit
                    ? "Character limit reached"
                    : nearLimit
                    ? `${counter.max - counter.length} characters remaining`
                    : ""}
                </span>
            </>
            )}
            {error ? (
                <p id={`${id}-error`} className={styles.err} role="alert">
                * {error}
                </p>
            ) : (
                hint && (
                <p id={`${id}-hint`} className={styles.hint}>
                    {hint}
                </p>
                )
            )}
        </div>
    );
}