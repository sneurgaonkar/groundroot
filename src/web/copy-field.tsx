// Something to take along, such as a key or an address, with a button that copies it.
import { useId, useRef, useState } from "react";
import { Button } from "./parts.tsx";

export function CopyField({ label, value, hint, main }: { label: string; value: string; hint?: string; main?: boolean }) {
  const box = useRef<HTMLInputElement>(null);
  const id = useId();
  const [note, setNote] = useState("");
  const copy = async () => {
    box.current?.select();
    try {
      await navigator.clipboard.writeText(value);
      setNote("Copied.");
    } catch {
      setNote("Your browser didn't allow copying. It is selected, so press Ctrl+C, or Command+C on a Mac.");
    }
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="with-button">
        <input ref={box} id={id} type="text" readOnly value={value} onFocus={(event) => event.currentTarget.select()} aria-describedby={hint && `${id}-hint`} />
        <Button kind={main ? "main" : "plain"} label={`Copy: ${label}`} onClick={() => void copy()}>Copy</Button>
      </div>
      {hint && <p id={`${id}-hint`} className="hint">{hint}</p>}
      <p role="status">{note}</p>
    </div>
  );
}
