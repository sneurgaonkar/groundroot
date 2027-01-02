// Which Slack channels to read, and the notice that has to be in each of them first.
import { API, type Returns } from "../../core/contract.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { Form } from "../../web/form.tsx";
import { Button, ErrorNote, LateNote, Load, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import { Step, type Next } from "./connect.tsx";
import type { Connection } from "./output.ts";

export function Channels({ id, go, onClose }: { id: string; go: (next: Next) => Promise<void>; onClose: () => void }) {
  const list = useLoad("channels", { params: { id } });
  const again = <Button busy={list.busy} busyLabel="Looking again…" onClick={() => void list.reload()}>Look again</Button>;
  return (
    <Step title="Pick the channels to read">
      <p>In Slack, open each channel you want and type /invite @Groundroot. Then it shows up here. Direct messages and channels shared with another company never do.</p>
      <p className="muted">Only want notes from automations? Then close this. They work without reading any channel.</p>
      <Load from={list} name="your channels" rows={3}>
        {({ channels }) => (channels.length === 0
          ? <><p>The app isn't in any channel yet.</p><div className="actions"><Button onClick={onClose}>Close for now</Button>{again}</div></>
          : <><Pick id={id} channels={channels} go={go} onClose={onClose} /><details className="more"><summary>A channel is missing</summary><div className="stack"><p>Invite the app to it in Slack, then look again.</p><div className="actions">{again}</div></div></details></>)}
      </Load>
    </Step>
  );
}

function Pick({ id, channels, go, onClose }: { id: string; go: (next: Next) => Promise<void>; onClose: () => void } & Returns<"channels">) {
  return (
    <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async (_read, form) => {
      const checked = API.saveChannels.body.safeParse({ channels: new FormData(form).getAll("channels") });
      if (!checked.success) throw new ApiFailure("channels", checked.error.issues[0]!.message, "Change the ticks, then save.");
      await go(await call("saveChannels", { params: { id }, body: checked.data }));
    }}>
      <fieldset className="field">
        <legend>Channels</legend>
        <div className="choices">{channels.map((one) => <label key={one.id} className="check"><input type="checkbox" name="channels" value={one.id} defaultChecked={one.picked} />{one.label}</label>)}</div>
      </fieldset>
      <p className="muted">Next you post a notice in each, so that everyone there knows. Until then nothing is read. If you take a tick away, the sentences from that channel are deleted here.</p>
    </Form>
  );
}

const WORDS = { none: ["warn", "No notice yet, not read"], unsure: ["warn", "Notice may be there, not read"], posted: ["good", "Read"] } as const;

export function Notices({ id, channels, refresh }: { id: string; channels: NonNullable<Connection["channels"]>; refresh: () => Promise<void> }) {
  const { say } = useSignedIn();
  const { busy, failure, run } = useAction();
  const waiting = channels.filter((one) => one.notice === "none"), unsure = channels.filter((one) => one.notice === "unsure");
  const post = (some: typeof channels, there: boolean) => void run(async () => {
    try {
      for (const one of some) await call("postNotice", { params: { id }, body: { channel: one.id, ...(there && { there }) } });
    } finally {
      await refresh();
    }
    say(`${there ? "Saved." : "The notice is posted."} What people write from now on comes in with the next update.`);
  });
  return (
    <>
      <ul className="notes">{channels.map((one) => <li key={one.id}>{one.label} <Tag tone={WORDS[one.notice][0]}>{WORDS[one.notice][1]}</Tag></li>)}</ul>
      {failure && <ErrorNote failure={failure} />}
      {waiting.length > 0 && (
        <LateNote title={waiting.length === 1 ? "One channel isn't read yet." : `${waiting.length} channels aren't read yet.`}>
          People should know first. This posts one fixed notice in {waiting.length === 1 ? waiting[0]!.label : "each of them"}, once. Reading starts with what is written after it.{" "}
          <Button busy={busy} busyLabel="Posting…" onClick={() => post(waiting, false)}>{waiting.length === 1 ? "Post the notice" : "Post the notices"}</Button>
        </LateNote>
      )}
      {unsure.map((one) => (
        <LateNote key={one.id} title={`Slack didn't say whether the notice is in ${one.label}.`}>
          Look in the channel.{" "}
          <Button busy={busy} busyLabel="Saving…" label={`It's there: ${one.label}`} onClick={() => post([one], true)}>It's there</Button>{" "}
          <Button busy={busy} busyLabel="Posting…" label={`Post it again: ${one.label}`} onClick={() => post([one], false)}>Post it again</Button>
        </LateNote>
      ))}
      <p className="muted">Replies in threads aren't read.</p>
    </>
  );
}
