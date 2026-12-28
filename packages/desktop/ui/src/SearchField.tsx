import { useState } from 'react';

import { Input, type InputProps } from './Input.tsx';
import { Key } from './Key.tsx';

export interface SearchFieldProps extends Omit<
  InputProps,
  'type' | 'value' | 'mono' | 'invalid' | 'onFocus' | 'onBlur'
> {
  value: string;
  /** The key that goes to it, as the system shows each key of it. */
  keys?: readonly string[] | undefined;
}

/**
 * A field that filters or searches what's under it, as wide as its row has room for. The key that
 * goes to it is at its end while it would do something there: until the field has focus, or holds
 * anything. Disabled, its key is dimmed with it.
 */
export function SearchField({ value, keys, disabled, ...props }: SearchFieldProps) {
  const [focused, setFocused] = useState(false);
  return (
    <div
      data-disabled={disabled ? '' : undefined}
      className={`relative min-w-0 flex-1 ${disabled ? 'text-fg-disabled' : ''}`}
    >
      <Input
        type="search"
        value={value}
        disabled={disabled}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        {...props}
      />
      {!focused && value === '' && keys && (
        <span className="pointer-events-none absolute inset-y-0 end-8 flex items-center">
          <Key keys={keys} quiet decorative />
        </span>
      )}
    </div>
  );
}
