import { Button, ErrorNote } from "./parts.tsx";
import { useAction } from "./use.ts";

/** One button that acts at once. A refusal shows below it. */
export function Act({ name, about, busy: busyLabel, kind = "quiet", run: work }: { name: string; about: string; busy: string; kind?: "main" | "plain" | "quiet"; run: () => Promise<unknown> }) {
  const { busy, failure, run } = useAction();
  return (
    <>
      <Button kind={kind} label={`${name}: ${about}`} busy={busy} busyLabel={busyLabel} onClick={() => void run(work)}>{name}</Button>
      {failure && <ErrorNote failure={failure} />}
    </>
  );
}
