import { useId } from 'react';
import styles from './Field.module.css';

export function useFieldControl(id: string | undefined, error?: string, hint?: string) {
  const autoId = useId();
  const fieldId = id ?? autoId;

  let describedBy: string | undefined;
  if (error) describedBy = `${fieldId}-error`;
  else if (hint) describedBy = `${fieldId}-hint`;

  const controlProps = {
    id: fieldId,
    className: [styles.control, error && styles.invalid].filter(Boolean).join(' '),
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy,
  } as const;

  return { fieldId, controlProps };
}