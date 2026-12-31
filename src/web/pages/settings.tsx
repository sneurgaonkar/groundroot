import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { call, checkFields, download } from "../api.ts";
import { CallSettings } from "../calls/settings.tsx";
import { ChatSettings } from "../chats.tsx";
import { MorningSettings } from "../morning.tsx";
import { kindsInWords } from "../../core/page-list.ts";
import { currencyChoices, MONTHS, WEEKDAYS, zoneChoices } from "../choices.ts";
import { CheckField, Field, Form, PasswordField, SelectField } from "../form.tsx";
import { bytes, clock, when } from "../format.ts";
import { Button, Confirm, Dialog, ErrorNote, Load, PageHead, Section } from "../parts.tsx";
import { Icon, iconFor } from "../icons.tsx";
import { PageGroups } from "../page-groups.tsx";
import { useSignedIn } from "../session.tsx";
import { useAction, useLoad } from "../use.ts";
import { TwoStepSettings } from "./two-step-settings.tsx";

/** The parts of this page, in its order. */
type Group = { title: string; parts: readonly (readonly [id: string, title: string])[] };
const FOR_ALL: readonly Group[] = [
  { title: "Workspace", parts: [["workspace", "Workspace"], ["modules", "Modules"], ["page-groups", "Page groups"], ["sample", "Sample company"]] },
  { title: "AI and calls", parts: [["calls", "Calls"], ["chats", "Chats with Ask"], ["morning", "Morning message"]] },
  { title: "Data", parts: [["backups", "Backups"], ["your-data", "Your data"]] },
];
const FOR_YOU: Group = { title: "You", parts: [["assistant", "Your AI assistant"], ["password", "Your password"], ["two-step", "Two-step sign-in"], ["devices", "Signed-in devices"]] };

/** The part that is being read: the last one that starts in the upper third of the window. At the very end, the one that was asked for. */
function useHere(ids: readonly string[]): string {
  const [here, setHere] = useState(ids[0]!);
  const list = ids.join(" ");
  useEffect(() => {
    const look = () => {
      const all = list.split(" "), top = (id: string) => document.getElementById(id)?.getBoundingClientRect().top ?? Infinity;
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2, asked = location.hash.slice(1);
      setHere(atEnd && window.scrollY > 0 ? (all.includes(asked) && top(asked) >= 0 ? asked : all.at(-1)!) : all.findLast((id) => top(id) < window.innerHeight / 3) ?? all[0]!);
    };
    look();
    window.addEventListener("scroll", look, { passive: true });
    window.addEventListener("hashchange", look);
    return () => { window.removeEventListener("scroll", look); window.removeEventListener("hashchange", look); };
  }, [list]);
  return here;
}

export default function Settings() {
  const { isOwner, person } = useSignedIn();
  /** A new password, or a change to two-step sign-in, signs out the other devices. */
  const [changes, setChanges] = useState(0);
  const groups = isOwner ? [...FOR_ALL, FOR_YOU] : [FOR_YOU];
  const here = useHere(groups.flatMap(({ parts }) => parts.map(([id]) => id)));
  return (
    <>
      <PageHead title="Settings" lead={isOwner ? "For the whole workspace, and for you." : "For you. An owner looks after the rest."} />
      <div className="settings">
        <nav aria-label="On this page" className="contents">
          {groups.map(({ title, parts }) => (
            <div key={title} role="group" aria-label={title}>
              <span className="nav-section" aria-hidden="true">{title}</span>
              <ul>{parts.map(([id, name]) => <li key={id}><a href={`#${id}`} aria-current={here === id ? "location" : undefined}>{name}</a></li>)}</ul>
            </div>
          ))}
        </nav>
        <div>
          {isOwner && (
            <>
              <Workspace /><Modules /><PageGroups /><Sample />
              <CallSettings /><ChatSettings /><MorningSettings />
              <Backups /><YourData />
            </>
          )}
          <Assistant />
          <Password onChanged={() => setChanges((n) => n + 1)} />
          <TwoStepSettings />
          <Devices again={`${changes} ${person.twoStep}`} />
        </div>
      </div>
    </>
  );
}

function Workspace() {
  const { workspace, refresh, say } = useSignedIn();
  const [zone, setZone] = useState(workspace.timeZone);
  return (
    <Section title="Workspace" id="workspace" note="Dates, weeks and money follow these on every page.">
      <Form submit="Save" busyLabel="Saving…" onSubmit={async (read) => {
        await call("settings", {
          body: {
            name: read("name"), currency: read("currency"), timeZone: read("timeZone"), weekStartsOn: Number(read("weekStartsOn")),
            fiscalYearStartMonth: Number(read("fiscalYearStartMonth")), readersSeeTranscripts: read("readersSeeTranscripts") === "yes",
            sellsByUsage: read("sellsByUsage") === "yes",
          },
        });
        await refresh();
        say("Workspace settings saved.");
      }}>
        <Field name="name" label="Company name" autoComplete="organization" defaultValue={workspace.name} />
        <SelectField name="timeZone" label="Time zone" groups={zoneChoices(workspace.timeZone)} value={zone} onChange={setZone} hint={`It's ${clock(new Date().toISOString(), zone)} there now.`} />
        <SelectField name="currency" label="Currency" options={currencyChoices(workspace.currency)} value={workspace.currency} />
        <SelectField name="weekStartsOn" label="Weeks start on" options={WEEKDAYS} value={String(workspace.weekStartsOn)} />
        <SelectField name="fiscalYearStartMonth" label="Fiscal year starts in" options={MONTHS} value={String(workspace.fiscalYearStartMonth)} />
        <CheckField name="readersSeeTranscripts" label="Readers may open full call transcripts" checked={workspace.readersSeeTranscripts} hint="Off means that only owners and editors can." />
        <CheckField name="sellsByUsage" label="We sell by use" checked={workspace.sellsByUsage} hint="Adds a price calculator to the Playbook in the Brain, for plans with an allowance and a price for extra use." />
      </Form>
    </Section>
  );
}

function Modules() {
  const { modules, refresh } = useSignedIn();
  const { busy, failure, run } = useAction();
  const [switching, setSwitching] = useState("");
  return (
    <Section title="Modules" id="modules" note="Turn off the parts your team doesn't use. Their data stays.">
      {failure && <ErrorNote failure={failure} />}
      <ul className="rows">
        {modules.map((module) => (
          <li key={module.name}>
            <span className="tile small"><Icon name={iconFor(module.name)} size={16} /></span>
            <div className="row-main">
              <span className="row-title" id={`module-${module.name}`}>{module.title}</span>
              <span className="muted">{module.description}{!module.dataReady && ` Waiting for ${kindsInWords(module.needs)}.`}</span>
            </div>
            <div className="row-aside">
              <button type="button" role="switch" className="switch" aria-checked={module.enabled} aria-labelledby={`module-${module.name}`} aria-disabled={busy || undefined} onClick={() => {
                setSwitching(module.name);
                void run(async () => {
                  await call("switchModule", { params: { name: module.name }, body: { enabled: !module.enabled } });
                  await refresh();
                });
              }}>
                <span className="knob" aria-hidden="true" />{busy && switching === module.name ? "Saving…" : module.enabled ? "On" : "Off"}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Sample() {
  const { sampleLoaded, refresh, say } = useSignedIn();
  const { busy, failure, run } = useAction();
  const [asking, setAsking] = useState(false);
  return (
    <Section title="Sample company" id="sample" note="Quillmere Shifts is made up. It lets you look around before you connect anything.">
      {failure && <ErrorNote failure={failure} />}
      <p>{sampleLoaded ? "It's loaded. Numbers never add the two together: what your own tools bring is only yours, and the rest stay sample ones. Until you remove it, the sample's facts, documents and changes sit next to yours, and its facts about how to count apply to your numbers too." : "It isn't loaded. Loading it doesn't change anything of yours."}</p>
      <div className="actions">
        {sampleLoaded ? <Button onClick={() => setAsking(true)}>Remove the sample company</Button> : (
          <Button busy={busy} busyLabel="Loading the sample. This can take a minute…" onClick={() => void run(async () => {
            await call("loadSample");
            await refresh();
            say("The sample company is loaded.");
          })}>Load the sample company</Button>
        )}
      </div>
      {asking && (
        <Confirm title="Remove the sample company?" yes="Remove it" busyLabel="Removing…" danger onClose={() => setAsking(false)} onYes={async () => {
          await call("removeSample");
          await refresh();
          say("The sample company is removed.");
        }}>
          <p>Everything from Quillmere Shifts goes away. Your own data stays, and you can load the sample again later.</p>
        </Confirm>
      )}
    </Section>
  );
}

const POLL_MS = 3000;

function Backups() {
  const list = useLoad("backups");
  const { say } = useSignedIn();
  const start = useAction();
  const running = list.data?.running ?? false;
  const { reload } = list;
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running) say("The backup has finished. Check that it's in the list.");
    wasRunning.current = running;
  }, [running, say]);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, reload]);
  return (
    <Section title="Backups" id="backups" note="One is made each week and the newest 8 are kept. The files are encrypted: they open only with your encryption password.">
      <Load from={list} name="backups" rows={2}>
        {({ backups }) => (
          <>
            {backups.length === 0 ? <p className="muted">No backup yet. Make the first one now, then download it to keep a copy outside Cloudflare.</p> : (
              <ul className="rows">{backups.map((backup) => <Backup key={backup.key} backup={backup} />)}</ul>
            )}
            {start.failure && <ErrorNote failure={start.failure} />}
            <div className="actions">
              <Button busy={start.busy || running} busyLabel="Making a backup…" onClick={() => void start.run(async () => { await call("startBackup"); await reload(); })}>Back up now</Button>
            </div>
          </>
        )}
      </Load>
    </Section>
  );
}

function Backup({ backup }: { backup: Returns<"backups">["backups"][number] }) {
  const { workspace } = useSignedIn();
  const { busy, failure, run } = useAction();
  const made = when(backup.createdAt, workspace.timeZone);
  return (
    <li>
      <div className="row-main"><span className="row-title">{made}</span><span className="muted">{bytes(backup.bytes)}</span></div>
      <div className="row-aside"><Button kind="quiet" busy={busy} busyLabel="Downloading…" label={`Download the backup from ${made}`} onClick={() => void run(() => download("downloadBackup", backup.key.split("/").at(-1)!, { key: backup.key }))}>Download</Button></div>
      {failure && <ErrorNote failure={failure} />}
    </li>
  );
}

function YourData() {
  return (
    <Section title="Your data" id="your-data" note="Take all of it with you, forget a person who asks for it, or delete everything." aside={<Link className="button plain" to="/your-data">Open Your data</Link>}>{null}</Section>
  );
}

function Assistant() {
  return (
    <Section title="Your AI assistant" id="assistant" note="Let Claude, Cursor or another assistant of your own read what you can read here." aside={<Link className="button plain" to="/assistant">Open Your AI assistant</Link>}>{null}</Section>
  );
}

function Password({ onChanged }: { onChanged: () => void }) {
  const { say, person } = useSignedIn();
  return (
    <Section title="Your password" id="password">
      <Form submit="Change password" busyLabel="Saving…" onSubmit={async (read, form) => {
        if (!read("current")) throw checkFields({ current: "Enter your current password." });
        await call("changePassword", { body: { current: read("current"), next: read("next") } });
        form.reset();
        onChanged();
        say("Your password is changed. Your other devices are signed out, and your keys for AI assistants have ended.");
      }}>
        <input type="text" name="username" autoComplete="username" value={person.email} readOnly hidden />
        <PasswordField name="current" label="Current password" />
        <PasswordField name="next" label="New password" isNew hint="At least 12 characters. A few random words work well." />
      </Form>
    </Section>
  );
}

type Session = Returns<"sessions">["sessions"][number];
function Devices({ again }: { again: string }) {
  const { refresh, say, person, workspace } = useSignedIn();
  const list = useLoad("sessions", undefined, again);
  const [asking, setAsking] = useState(false);
  const [ending, setEnding] = useState<Session | null>(null);
  const time = (iso: string) => when(iso, workspace.timeZone);
  return (
    <Section title="Signed-in devices" id="devices" note="Lost a laptop, or used a shared one? Sign out of all of them.">
      <Load from={list} name="your devices" rows={2}>
        {({ sessions }) => (
          <>
            <ul className="rows" aria-label="Signed-in devices">
              {sessions.map((one) => (
                <li key={one.id}>
                  <div className="row-main"><span className="row-title">Signed in {time(one.startedAt)}</span><span className="muted">{one.here ? "This device" : `Last used ${time(one.lastUsedAt)}`}</span></div>
                  {!one.here && <div className="row-aside"><Button kind="quiet" label={`Sign out the device from ${time(one.startedAt)}`} onClick={() => setEnding(one)}>Sign out</Button></div>}
                </li>
              ))}
            </ul>
            <p className="hint">We don't save what kind of device it is, or where. If you don't know one of these times, sign it out and change your password.</p>
          </>
        )}
      </Load>
      <div className="actions"><Button onClick={() => setAsking(true)}>Sign out everywhere</Button></div>
      {ending && (
        <Dialog title="Sign out this device?" onClose={() => setEnding(null)}>
          <Form submit="Sign it out" busyLabel="Signing out…" danger onCancel={() => setEnding(null)} onSubmit={async (read) => {
            await call("endSession", { params: { id: ending.id }, body: { password: read("password") } });
            setEnding(null);
            say("That device is signed out.");
            await list.reload();
            // The button that opened this is gone.
            document.getElementById("devices")?.querySelector("h2")?.focus();
          }}>
            <p>The one that signed in {time(ending.startedAt)}. It stops working at once.</p>
            <input type="text" name="username" autoComplete="username" value={person.email} readOnly hidden />
            <PasswordField name="password" label="Your password" />
          </Form>
        </Dialog>
      )}
      {asking && (
        <Confirm title="Sign out everywhere?" yes="Sign out everywhere" busyLabel="Signing out…" onClose={() => setAsking(false)} onYes={async () => { await call("signOutEverywhere"); await refresh(); }}>
          <p>You're signed out on every device, this one included, and your keys for AI assistants end. Your password stays the same.</p>
        </Confirm>
      )}
    </Section>
  );
}
