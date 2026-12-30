import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { call, checkFields, download } from "../api.ts";
import { currencyChoices, kindsInWords, MONTHS, WEEKDAYS, zoneChoices } from "../choices.ts";
import { CheckField, Field, Form, PasswordField, SelectField } from "../form.tsx";
import { bytes, clock, when } from "../format.ts";
import { Button, Confirm, ErrorNote, Load, PageHead, Section } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useAction, useLoad } from "../use.ts";
import { TwoStepSettings } from "./two-step-settings.tsx";

export default function Settings() {
  const { isOwner } = useSignedIn();
  return (
    <>
      <PageHead title="Settings" lead={isOwner ? "For the whole workspace, and for you." : "For you. An owner looks after the rest."} />
      {isOwner && <><Workspace /><Modules /><Sample /><Backups /><YourData /></>}
      <Password />
      <TwoStepSettings />
      <Devices />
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
      <p>{sampleLoaded ? "It's loaded. Its data is mixed in on every page until you remove it." : "It isn't loaded. Loading it doesn't change anything of yours."}</p>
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
    <Section title="Your data" id="your-data" note="Take all of it with you, forget a person who asks for it, or delete everything.">
      <div className="actions"><Link className="button plain" to="/your-data">Open Your data</Link></div>
    </Section>
  );
}

function Password() {
  const { say, person } = useSignedIn();
  return (
    <Section title="Your password" id="password">
      <Form submit="Change password" busyLabel="Saving…" onSubmit={async (read, form) => {
        if (!read("current")) throw checkFields({ current: "Enter your current password." });
        await call("changePassword", { body: { current: read("current"), next: read("next") } });
        form.reset();
        say("Your password is changed.");
      }}>
        <input type="text" name="username" autoComplete="username" value={person.email} readOnly hidden />
        <PasswordField name="current" label="Current password" />
        <PasswordField name="next" label="New password" isNew hint="At least 12 characters. A few random words work well." />
      </Form>
    </Section>
  );
}

function Devices() {
  const { refresh } = useSignedIn();
  const [asking, setAsking] = useState(false);
  return (
    <Section title="Signed-in devices" id="devices" note="Lost a laptop, or used a shared one? Sign out of all of them.">
      <div className="actions"><Button onClick={() => setAsking(true)}>Sign out everywhere</Button></div>
      {asking && (
        <Confirm title="Sign out everywhere?" yes="Sign out everywhere" busyLabel="Signing out…" onClose={() => setAsking(false)} onYes={async () => { await call("signOutEverywhere"); await refresh(); }}>
          <p>You're signed out on every device, this one included. Your password stays the same.</p>
        </Confirm>
      )}
    </Section>
  );
}
