import type { KeyboardEvent, ReactNode } from 'react';

// Moved verbatim from src/pages/Auth/LoginPage.tsx (A-F1 split) — no
// behaviour change. The floating-label input used by the login form.

export interface FieldProps {
  id: string;
  label: string;
  type: string;
  value: string;
  onChange: (v: string) => void;
  icon: ReactNode;
  trailing?: ReactNode;
  autoComplete?: string;
  invalid?: boolean;
  disabled?: boolean;
  onKeyEvent?: (e: KeyboardEvent<HTMLInputElement>) => void;
}

export default function Field({
  id,
  label,
  type,
  value,
  onChange,
  icon,
  trailing,
  autoComplete,
  invalid,
  disabled,
  onKeyEvent,
}: FieldProps) {
  return (
    <div className={`cp-field ${invalid ? 'is-invalid' : ''}`}>
      <span className="cp-field-icon">{icon}</span>
      <input
        id={id}
        name={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyEvent}
        onKeyUp={onKeyEvent}
        autoComplete={autoComplete}
        disabled={disabled}
        placeholder=" "
        className="cp-input"
        aria-invalid={invalid || undefined}
      />
      <label htmlFor={id} className="cp-label">
        {label}
      </label>
      {trailing && <span className="absolute right-2 top-1/2 -translate-y-1/2">{trailing}</span>}
    </div>
  );
}
