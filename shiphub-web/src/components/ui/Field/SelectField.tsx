import { SelectHTMLAttributes } from "react";
import { FieldShell } from "./FieldShell";
import { useFieldControl } from "./useFieldControl";
import styles from "./Field.module.css";

export interface Option<T extends string = string> {
  value: T;
  label: string;
}

interface SelectFieldProps<T extends string>
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value' | 'size'> {
  label: string;
  hideLabel?: boolean;
  hint?: string;                      // 1. new prop
  error?: string;
  value: T | '';
  options: readonly Option<T>[];
  emptyLabel?: string;
  onChange: (value: T | '') => void;
}

export function SelectField<T extends string>({
  label, hideLabel, hint, error, value, options, emptyLabel, onChange, className, id, ...rest
}: Readonly<SelectFieldProps<T>>) {                                          
  const { fieldId } = useFieldControl(id, error, hint); 

  return (
    <FieldShell
      id={fieldId} label={label} hideLabel={hideLabel}
      hint={hint} error={error} className={className}        
    >
        <select
            id={fieldId}
            className={[styles.control, error && styles.invalid].filter(Boolean).join(' ')}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${fieldId}-error` : undefined}
            value={value}
            onChange={(e) => onChange(e.target.value as T | '')}
            {...rest}
        >
            {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
            {options.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
            ))}
        </select>
    </FieldShell>
  );
}