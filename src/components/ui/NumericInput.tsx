'use client';

import React, { useState } from 'react';

export interface NumericInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> {
  value: number;
  onValueChange: (next: number) => void;
}

/**
 * Controlled numeric input that lets users freely delete all digits (including leading "0"),
 * type decimals like ".20" or "0.", and syncs cleanly without snapping back to 0 while typing.
 */
export function NumericInput({
  value,
  onValueChange,
  onFocus,
  onBlur,
  min,
  max,
  inputMode = 'decimal',
  ...rest
}: NumericInputProps) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');

  const displayed = editing ? text : Number.isFinite(value) ? String(value) : '';

  return (
    <input
      {...rest}
      type="text"
      inputMode={inputMode}
      value={displayed}
      onFocus={(e) => {
        setEditing(true);
        setText(Number.isFinite(value) ? String(value) : '');
        onFocus?.(e);
      }}
      onChange={(e) => {
        const raw = e.target.value.replace(/,/g, '.');
        if (!/^-?[0-9]*\.?[0-9]*$/.test(raw)) return;
        setText(raw);
        if (raw === '' || raw === '-' || raw === '.' || raw === '-.') return;
        const n = Number(raw);
        if (Number.isFinite(n)) onValueChange(n);
      }}
      onBlur={(e) => {
        setEditing(false);
        const trimmed = text.trim();
        const parsed = Number(trimmed);
        if (trimmed !== '' && Number.isFinite(parsed)) {
          let next = parsed;
          if (min != null && Number.isFinite(Number(min))) next = Math.max(Number(min), next);
          if (max != null && Number.isFinite(Number(max))) next = Math.min(Number(max), next);
          onValueChange(next);
        }
        onBlur?.(e);
      }}
    />
  );
}
