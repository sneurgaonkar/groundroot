// Forms: labels, hints and errors tied to their fields, one way to send.
import { createContext, use, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { Button, ErrorNote } from "./parts.tsx";
import { useAction } from "./use.ts";

const FieldErrors = createContext<Record<string, string>>({});

type FormProps = {
  submit: string;
  busyLabel: string;
  /** Gets a function that reads a field as text. Throw or let a call throw to show the reason. */
  onSubmit: (read: (name: string) => string, form: HTMLFormElement) => Promise<unknown>;
  onCancel?: () => void;
  /** Colors the button as a warning, for what can't be undone. */
  danger?: boolean;
  /** For a small form beside the page's main button. */
  plain?: boolean;
  children: ReactNode;
};
export function Form({ submit, busyLabel, onSubmit, onCancel, danger, plain, children }: FormProps) {
  const { busy, failure, run } = useAction();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    // Go to the first marked field, or to the message if no field is to blame.
    if (failure) (form.current?.querySelector<HTMLElement>("[aria-invalid=true]") ?? form.current?.querySelector<HTMLElement>("[role=alert]"))?.focus();
  }, [failure]);
  return (
    <form
      ref={form}
      className="stack"
      method="post"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const element = event.currentTarget;
        const values = new FormData(element);
        void run(() => onSubmit((name) => String(values.get(name) ?? ""), element));
      }}
    >
      {failure && <ErrorNote failure={failure} />}
      <FieldErrors value={failure?.fields ?? {}}>{children}</FieldErrors>
      <div className="actions">
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
        <Button type="submit" kind={danger ? "danger" : plain ? "plain" : "main"} busy={busy} busyLabel={busyLabel}>{submit}</Button>
      </div>
    </form>
  );
}

type Shared = { name: string; label: string; hint?: ReactNode };
function useField({ name, hint }: Shared) {
  const id = useId();
  const error = use(FieldErrors)[name];
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return {
    error,
    control: { id, name, "aria-describedby": described, "aria-invalid": error ? (true as const) : undefined },
    notes: (
      <>
        {hint && <p id={`${id}-hint`} className="hint">{hint}</p>}
        {error && <p id={`${id}-error`} className="field-error">{error}</p>}
      </>
    ),
  };
}

export function Field({ label, hint, ...input }: Shared & InputHTMLAttributes<HTMLInputElement>) {
  const { control, notes } = useField({ label, hint, name: input.name });
  return (
    <div className="field">
      <label htmlFor={control.id}>{label}</label>
      <input type="text" {...input} {...control} />
      {notes}
    </div>
  );
}

export function TextAreaField({ label, hint, ...input }: Shared & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const { control, notes } = useField({ label, hint, name: input.name });
  return (
    <div className="field">
      <label htmlFor={control.id}>{label}</label>
      <textarea rows={4} {...input} {...control} />
      {notes}
    </div>
  );
}

export function PasswordField({ label, hint, name, isNew }: Shared & { isNew?: boolean }) {
  const [shown, setShown] = useState(false);
  const { control, notes } = useField({ label, hint, name });
  return (
    <div className="field">
      <label htmlFor={control.id}>{label}</label>
      <div className="with-button inside">
        <input {...control} type={shown ? "text" : "password"} autoComplete={isNew ? "new-password" : "current-password"} autoCapitalize="none" spellCheck={false} />
        <Button kind="quiet" onClick={() => setShown(!shown)} label={`${shown ? "Hide" : "Show"} ${label.toLowerCase()}`}>{shown ? "Hide" : "Show"}</Button>
      </div>
      {notes}
    </div>
  );
}

export type Option = { value: string; label: string };
export type OptionGroup = { label: string; options: Option[] };
export function SelectField({ label, hint, name, options, groups, value, onChange }: Shared & { options?: Option[]; groups?: OptionGroup[]; value: string; onChange?: (value: string) => void }) {
  const { control, notes } = useField({ label, hint, name });
  const draw = (list: Option[]) => list.map((option) => <option key={option.value} value={option.value}>{option.label}</option>);
  return (
    <div className="field">
      <label htmlFor={control.id}>{label}</label>
      <select {...control} defaultValue={value} onChange={(event) => onChange?.(event.target.value)}>
        {options && draw(options)}
        {groups?.map((group) => <optgroup key={group.label} label={group.label}>{draw(group.options)}</optgroup>)}
      </select>
      {notes}
    </div>
  );
}

export function CheckField({ label, hint, name, checked, onChange }: Shared & { checked: boolean; onChange?: (checked: boolean) => void }) {
  const { control, notes } = useField({ label, hint, name });
  return (
    <div className="field">
      <label className="check"><input type="checkbox" {...control} value="yes" defaultChecked={checked} onChange={(event) => onChange?.(event.target.checked)} />{label}</label>
      {notes}
    </div>
  );
}

export function RadioField({ label, name, options, value }: Shared & { options: (Option & { hint: string })[]; value: string }) {
  const id = useId();
  return (
    <fieldset className="field">
      <legend>{label}</legend>
      {options.map((option) => (
        <div key={option.value} className="choice">
          <label className="check"><input type="radio" name={name} value={option.value} defaultChecked={option.value === value} aria-describedby={`${id}-${option.value}`} />{option.label}</label>
          <p id={`${id}-${option.value}`} className="hint">{option.hint}</p>
        </div>
      ))}
    </fieldset>
  );
}
