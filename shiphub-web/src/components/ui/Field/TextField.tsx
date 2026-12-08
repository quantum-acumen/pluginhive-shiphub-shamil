import { InputHTMLAttributes } from "react";
import { FieldShell } from "./FieldShell";
import { useFieldControl } from "./useFieldControl";

interface TextFieldProps
    extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'size'> {
    label: string;
    hideLabel?: boolean;
    hint?: string;
    error?: string;
    onChange: (value: string) => void;
}

export function TextField({
    label, hideLabel, hint, error, onChange, className, id, ...rest 
}: Readonly<TextFieldProps>) {
  const { fieldId, controlProps } = useFieldControl(id, error, hint);
  return (
    <FieldShell
        id={fieldId} label={label} hideLabel={hideLabel}
        hint={hint} error={error} className={className}
        >
        <input {...controlProps} onChange={(e) => onChange(e.target.value)} {...rest} />
    </FieldShell>
  );
}