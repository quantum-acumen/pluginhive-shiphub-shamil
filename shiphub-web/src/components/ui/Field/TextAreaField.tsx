import { TextareaHTMLAttributes } from "react";
import { FieldShell } from "./FieldShell";
import { useFieldControl } from "./useFieldControl";

interface TextAreaFieldProps
    extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "value"> {
    label: string;
    hideLabel?: boolean;
    hint?: string;
    error?: string;
    value: string;           
    onChange: (value: string) => void;
    maxLength?: number;  
    showCount?: boolean;         
}

export function TextAreaField({
    label, hideLabel, hint, error, value, onChange, className, id,
    rows = 4, maxLength, showCount = true, ...rest
}: Readonly<TextAreaFieldProps>) {
    const { fieldId, controlProps } = useFieldControl(id, error, hint);

    return (
        <FieldShell
            id={fieldId} label={label} hideLabel={hideLabel}
            hint={hint} error={error} className={className}
            counter={
                maxLength !== undefined && showCount ? 
                { length: value.length, max: maxLength } : undefined 
            }
        >
        <textarea
            {...controlProps}
            rows={rows}
            value={value}
            maxLength={maxLength}
            onChange={(e) => onChange(e.target.value)}
            {...rest}
        />
        </FieldShell>
    );
}