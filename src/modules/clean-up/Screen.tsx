import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate } from "react-router";
import type { ScreenProps } from "../../core/module.ts";
import { call } from "../../web/api.ts";
import { plural } from "../../web/format.ts";
import { Button, LateNote } from "../../web/parts.tsx";
import { useCanOpen } from "../../web/session.tsx";
import { Batches } from "./batches.tsx";
import { output, type Body } from "./output.ts";
import { Permission } from "./permission.tsx";
import { CleanUpContext } from "./shared.tsx";
import { Sorted, Suggestions } from "./suggestions.tsx";

const POLL_MS = 3000;

/** Automations stood here until January 2027, and people keep links. */
export default function Screen(props: ScreenProps<Body>) {
  return location.hash === "#automations" ? <Navigate to="/m/automations" replace /> : <CleanUpPage {...props} />;
}

function CleanUpPage({ body: first }: ScreenProps<Body>) {
  const { body, failure, busy, refresh } = useFresh(first);
  const canOpen = useCanOpen();
  const cleanUp = useMemo(() => ({ body, refresh }), [body, refresh]);
  return (
    <CleanUpContext value={cleanUp}>
      <Progress body={body} />
      {failure && (
        <LateNote title="This may be out of date.">
          We couldn't refresh this page, so you're seeing the last version we got.{" "}
          <Button onClick={() => void refresh()} busy={busy} busyLabel="Trying again…">Try again</Button>
        </LateNote>
      )}
      <Batches running />
      <Suggestions />
      <Batches running={false} />
      <div className="columns">
        <div><Permission /></div>
        <div><Sorted /></div>
      </div>
      {canOpen("automations") && <p className="muted">Notes and other small jobs that happen by themselves have a page of their own. <Link to="/m/automations">Open Automations</Link></p>}
    </CleanUpContext>
  );
}

/** Asks again every few seconds while changes are on their way, and not while nobody is looking. */
function useFresh(first: Body) {
  const [state, setState] = useState({ body: first, failure: false, busy: false });
  const newest = useRef(0);
  const asking = useRef(0);
  /** The answer that was asked for last wins, so an older one can't bring back what just changed. */
  const refresh = useCallback(async () => {
    const mine = ++newest.current;
    asking.current++;
    setState((old) => ({ ...old, busy: true }));
    try {
      const body = output.parse((await call("module", { params: { name: "clean-up" } })).body);
      if (mine === newest.current) setState({ body, failure: false, busy: false });
    } catch {
      // Shown above what is already on the page, with a button to try again.
      if (mine === newest.current) setState((old) => ({ ...old, failure: true, busy: false }));
    } finally {
      asking.current--;
    }
  }, []);
  // A page that was kept from before is followed by a newer one. What this page asked for itself is newer still.
  useEffect(() => { if (newest.current === 0) setState((old) => ({ ...old, body: first })); }, [first]);
  const on = state.body.batches.some(({ running }) => running);
  useEffect(() => {
    if (!on) return;
    const look = () => { if (document.visibilityState === "visible" && asking.current === 0) void refresh(); };
    const timer = setInterval(look, POLL_MS);
    document.addEventListener("visibilitychange", look);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", look); };
  }, [on, refresh]);
  return { ...state, refresh };
}

/** Tells a screen reader when the work starts and how it ended, and nothing in between. */
function Progress({ body }: { body: Body }) {
  const [said, say] = useState("");
  const before = useRef<string[]>([]);
  const running = body.batches.filter((batch) => batch.running).map(({ id }) => id);
  const key = running.join(" ");
  useEffect(() => {
    const done = body.batches.filter(({ id }) => before.current.includes(id) && !running.includes(id));
    before.current = running;
    const trouble = done.flatMap(({ rows }) => rows).filter(({ problem }) => problem !== null).length;
    if (running.length > 0) say("Groundroot is working on your changes.");
    else if (done.length > 0) say(trouble === 0 ? "All changes are finished." : `The changes are finished. ${plural(trouble, "record needs", "records need")} a look.`);
    // Only when a batch starts or ends.
  }, [key]);
  return <p role="status" className="hidden">{said}</p>;
}
