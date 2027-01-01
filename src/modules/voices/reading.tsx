// What still has to be read, and a button for who doesn't want to wait for the night.
import { useEffect, useRef, useState } from "react";
import { call } from "../../web/api.ts";
import { day, number, plural } from "../../web/format.ts";
import { Button, ErrorNote, LateNote } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";
import type { LeftOut } from "../../voices/topics.ts";
import type { Body } from "./output.ts";

type State = NonNullable<Body["reading"]>;
const STOPPED = {
  ai_off: ["The AI is switched off.", "The calls stay in line. They are read once the AI is on again."],
  ai_limit: ["The AI limit is used up.", "The calls stay in line. Reading goes on when the limit starts again, or when an owner raises the limit."],
  ai_unavailable: ["The AI didn't answer.", "What was read is saved. Try again in a few minutes, or leave the rest to tonight."],
} as const;
const OF = { off: "ai_off", limit: "ai_limit" } as const;

export function Reading({ reading: { ai, waiting, failed, calls }, onRead }: { reading: State; onRead: () => void }) {
  const { say } = useSignedIn();
  const { busy, failure, run } = useAction();
  const [far, setFar] = useState<{ read: number; left: number } | null>(null);
  const [stopped, setStopped] = useState<keyof typeof STOPPED | null>(null);
  const going = useRef(false);
  useEffect(() => () => { going.current = false; }, []);

  /** A few calls at a time, so that closing the page loses nothing. */
  const read = (again: boolean) => void run(async () => {
    going.current = true;
    setStopped(null);
    setFar({ read: 0, left: waiting + (again ? failed : 0) });
    let done = 0;
    let couldNot = 0;
    let why = "";
    try {
      for (let first = true; ; first = false) {
        const round = await call("readCalls", { body: { again: again && first } });
        done += round.read;
        couldNot += round.failed;
        if (round.stopped) { setStopped(round.stopped); why = ` ${STOPPED[round.stopped].join(" ")}`; }
        if (round.stopped || round.left === 0 || !going.current || round.read + round.failed === 0) break;
        setFar({ read: done, left: round.left });
      }
    } finally {
      going.current = false;
      setFar(null);
      if (done + couldNot > 0) {
        say(`${plural(done, "call")} read.${couldNot > 0 ? ` ${plural(couldNot, "call")} couldn't be read.` : ""}${why}`);
        onRead();
      }
    }
  });

  const off = ai === "on" ? null : OF[ai];
  const why = stopped ?? (waiting + failed > 0 ? off : null);
  if (waiting + failed === 0 && !why && !failure) return null;
  return (
    <div className="sheet reading">
      {why && <LateNote title={STOPPED[why][0]}>{STOPPED[why][1]}</LateNote>}
      {failure && <ErrorNote failure={failure} />}
      <div role="status">
        {far
          ? <p><strong>Reading calls.</strong> {number(far.read)} read, {number(far.left)} to go. You can keep using this page, but leave it open.</p>
          : waiting > 0 && <p><strong>{plural(waiting, "new call")} to read.</strong> {off ? "" : "This happens by itself every night."}</p>}
      </div>
      {far ? <Button onClick={() => { going.current = false; }}>Stop after these</Button> : waiting > 0 && !off && <div className="actions"><Button busy={busy} busyLabel="Reading…" onClick={() => read(false)}>Read new calls now</Button></div>}
      {failed > 0 && !far && (
        <details className="more">
          <summary>{plural(failed, "call")} couldn't be read</summary>
          <div className="stack">
            <ul className="rows">
              {calls.map(({ id, title, company, day: on, again }) => (
                <li key={id}>
                  <div className="row-main"><span className="row-title">{title}</span><span className="muted">{company ?? "Company not known"}, {day(on)}</span></div>
                  <div className="row-aside">{again ? "We try again tonight" : "We stopped trying"}</div>
                </li>
              ))}
            </ul>
            {failed > calls.length && <p className="muted">And {number(failed - calls.length)} more.</p>}
            {!off && <div className="actions"><Button busy={busy} busyLabel="Reading…" onClick={() => read(true)}>Try these again now</Button></div>}
          </div>
        </details>
      )}
    </div>
  );
}

const WHY: Record<LeftOut, string> = {
  internal: "No customer is marked on it, so it looks like a call among your own team",
  no_show: "Nobody but your side spoke, so it looks like the customer didn't come",
  too_short: "Fewer than 20 words were said",
  one_speaker: "The transcript doesn't tell the speakers apart, so we can't know who said what",
};

export function LeftOutCalls({ count, calls }: State["leftOut"]) {
  return (
    <details className="more">
      <summary>{plural(count, "call")} left out</summary>
      <div className="stack">
        <p className="muted">No quotes come from these, and they aren't counted. If one was with a customer, open it under Calls and say who the customers are.</p>
        <ul className="rows">
          {calls.map(({ id, title, company, day: on, why }) => (
            <li key={id}><div className="row-main"><span className="row-title">{title}</span><span className="muted">{company ?? "Company not known"}, {day(on)}</span><span>{WHY[why]}.</span></div></li>
          ))}
        </ul>
        {count > calls.length && <p className="muted">And {number(count - calls.length)} more.</p>}
      </div>
    </details>
  );
}
