import { useId, type KeyboardEvent, type ReactNode, type Ref } from 'react';

import { Input } from './Input.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';

/** One method the repository allows. */
export interface MergeMethod<T extends string> {
  value: T;
  /** One or two words: "Squash", "Rebase", "Merge commit". */
  label: string;
}

export interface MergeMethodsProps<T extends string> {
  /** Only the methods the repository allows. */
  methods: readonly MergeMethod<T>[];
  value: T | undefined;
  onChange: (value: T) => void;
  /** What isn't offered, and why: "Merge commits are off in this repo". */
  note?: ReactNode;
  /** The key that steps through the methods, shown after the control. */
  keys?: readonly string[] | undefined;
  /** It can't be changed now, as once it was pressed with: dimmed, the chosen one still marked. */
  disabled?: boolean | undefined;
}

/** The methods a repository allows, as a segmented control, with a note on any it doesn't. */
export function MergeMethods<T extends string>({
  methods,
  value,
  onChange,
  note,
  keys,
  disabled,
}: MergeMethodsProps<T>) {
  return (
    <div className="flex items-center gap-8">
      <SegmentedControl
        label="Method"
        kind="choice"
        size="sm"
        items={methods}
        value={value}
        onChange={onChange}
        keys={keys}
        disabled={disabled}
      />
      {note !== undefined && <span className="text-fg-muted text-small">{note}</span>}
    </div>
  );
}

/** One of the two fields of a squash: what it holds, which GitHub's own text fills until it's changed. */
export interface CommitField {
  value: string;
  onChange: (value: string) => void;
  /** GitHub's own text, which stands where nothing is typed, and is what's sent then. */
  placeholder?: string | undefined;
  /** A key pressed in the field, such as `Esc`, which leaves it for the panel. */
  onKeyDown?: ((event: KeyboardEvent<HTMLElement>) => void) | undefined;
}

export interface CommitTextProps {
  title: CommitField;
  message: CommitField;
  /** The title's field, for the key that edits the commit to focus. */
  titleRef?: Ref<HTMLInputElement> | undefined;
  /** The message's field, for a key that moves on to it to focus. */
  messageRef?: Ref<HTMLTextAreaElement> | undefined;
  /** What they hold was pressed with: they keep it, in the quieter colour, and nothing changes it. */
  readOnly?: boolean | undefined;
}

/**
 * The commit a squash makes: its title and its message. They start from what GitHub would write,
 * and only what the reader types is sent. The window takes the characters that turn text around
 * out of GitHub's text before it goes here, so what's shown is what's sent.
 */
export function CommitText({
  title,
  message,
  titleRef,
  messageRef,
  readOnly = false,
}: CommitTextProps) {
  const id = useId();
  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col gap-6">
        <label htmlFor={`${id}-title`} className="text-fg text-ui-strong">
          Commit title
        </label>
        <Input
          id={`${id}-title`}
          ref={titleRef}
          value={title.value}
          placeholder={title.placeholder}
          readOnly={readOnly}
          onChange={(event) => title.onChange(event.currentTarget.value)}
          onKeyDown={title.onKeyDown}
        />
      </div>
      <div className="flex flex-col gap-6">
        <label htmlFor={`${id}-message`} className="text-fg text-ui-strong">
          Message
        </label>
        <textarea
          id={`${id}-message`}
          ref={messageRef}
          rows={3}
          value={message.value}
          placeholder={message.placeholder}
          readOnly={readOnly}
          onChange={(event) => message.onChange(event.currentTarget.value)}
          onKeyDown={message.onKeyDown}
          className="w-full min-w-0 resize-none rounded-sm border border-border bg-bg-well px-8 py-6 text-fg code-text placeholder:text-fg-subtle read-only:text-fg-muted hover:border-border-strong read-only:hover:border-border focus-visible:shadow-ring read-only:focus-visible:shadow-none"
        />
      </div>
    </div>
  );
}
