import { useId, useRef, useState } from "react";
import { TWO_STEP_ROLES, type Returns } from "../../core/contract.ts";
import { call } from "../api.ts";
import { ROLE_CHOICES, roleName } from "../choices.ts";
import { Field, Form, RadioField } from "../form.tsx";
import { when } from "../format.ts";
import { Icon } from "../icons.tsx";
import { Button, Confirm, Dialog, focusTitle, Load, PageHead, Section, Tag } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useLoad } from "../use.ts";

type People = Returns<"people">;
type Person = People["people"][number];
type Invite = People["invites"][number];
type Open = { kind: "invite" } | { kind: "role" | "reset" | "twoStep" | "signOut" | "remove"; person: Person } | { kind: "cancel"; invite: Invite } | null;

export default function PeoplePage() {
  const { person: me, workspace, say } = useSignedIn();
  const list = useLoad("people");
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const done = async (message: string) => { say(message); await list.reload(); };
  /** For when the button that opened the dialog is about to disappear. */
  const doneAndGone = async (message: string) => { await done(message); setTimeout(focusTitle); };

  return (
    <>
      <PageHead title="People" lead="Who can open this workspace, and what they may do.">
        <Button kind="main" onClick={() => setOpen({ kind: "invite" })}>Invite someone</Button>
      </PageHead>
      <Load from={list} name="people">
        {({ people, invites }) => (
          <>
            <ul className="rows people">
              {people.map((person) => <OnePerson key={person.id} person={person} me={person.id === me.id} setOpen={setOpen} />)}
            </ul>
            <Section title="Waiting links" note="Each link works once. Groundroot shows it only when you make it.">
              {invites.length === 0 ? <p className="muted">No links are waiting to be used.</p> : (
                <ul className="rows key-rows">
                  {invites.map((invite) => (
                    <li key={invite.id}>
                      <span className="tile small"><Icon name="page" size={16} /></span>
                      <div className="row-main">
                        <span className="row-title">{invite.email}</span>
                        <span className="muted">{invite.purpose === "invite" ? `Invite as ${roleName(invite.role).toLowerCase()}` : "New password"}. Works until {when(invite.expiresAt, workspace.timeZone)}</span>
                      </div>
                      <div className="row-aside"><Button kind="quiet" label={`Cancel link for ${invite.email}`} onClick={() => setOpen({ kind: "cancel", invite })}>Cancel link</Button></div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </>
        )}
      </Load>

      {open?.kind === "invite" && <InviteDialog onClose={close} onMade={() => void list.reload()} />}
      {open?.kind === "reset" && <ResetDialog person={open.person} onClose={close} onMade={() => void list.reload()} />}
      {open?.kind === "role" && (
        <Dialog title={`Change role of ${open.person.name}`} onClose={close}>
          <Form submit="Save role" busyLabel="Saving…" onCancel={close} onSubmit={async (read) => {
            await call("changeRole", { params: { id: open.person.id }, body: { role: read("role") as Person["role"] } });
            close();
            await done(`${open.person.name} is now ${article(read("role"))}.`);
          }}>
            <RadioField name="role" label="Role" options={ROLE_CHOICES} value={open.person.role} />
          </Form>
        </Dialog>
      )}
      {open?.kind === "twoStep" && (
        <Confirm title={`Reset two-step sign-in of ${open.person.name}?`} yes="Reset it" busyLabel="Resetting…" danger onClose={close} onYes={async () => {
          await call("resetTwoStep", { params: { id: open.person.id } });
          await doneAndGone(`Two-step sign-in of ${open.person.name} is off, and they're signed out everywhere.`);
        }}>
          <p>For someone who lost their phone and their backup codes. <strong>Make sure it's really them asking,</strong> in person or by a call: afterwards their password alone lets them in.</p>
          <p>They're signed out everywhere{TWO_STEP_ROLES.includes(open.person.role) && ", and they set it up again before they can use anything else"}. Every owner sees a note about it.</p>
        </Confirm>
      )}
      {open?.kind === "signOut" && (
        <Confirm title={`Sign out ${open.person.name} everywhere?`} yes="Sign them out" busyLabel="Signing out…" onClose={close} onYes={async () => {
          await call("endPersonSessions", { params: { id: open.person.id } });
          await done(`${open.person.name} is signed out everywhere.`);
        }}>
          <p>For a lost laptop, or a device that isn't theirs any more. Their keys for AI assistants end too. Their password stays the same, so they can sign in again. If someone else may know it, also reset their password.</p>
        </Confirm>
      )}
      {open?.kind === "remove" && (
        <Confirm title={`Remove ${open.person.name}?`} yes="Remove" busyLabel="Removing…" danger onClose={close} onYes={async () => {
          await call("removePerson", { params: { id: open.person.id } });
          await doneAndGone(`${open.person.name} was removed.`);
        }}>
          <p>They're signed out at once and can't come back without a new invite. The answers they saved in Ask are deleted. What they did stays in the activity log.</p>
        </Confirm>
      )}
      {open?.kind === "cancel" && (
        <Confirm title="Cancel this link?" yes="Cancel the link" busyLabel="Canceling…" danger onClose={close} onYes={async () => {
          await call("cancelInvite", { params: { id: open.invite.id } });
          await doneAndGone("The link no longer works.");
        }}>
          <p>The link for {open.invite.email} stops working. You can make a new one at any time.</p>
        </Confirm>
      )}
    </>
  );
}

const initials = (name: string): string => name.trim().split(/\s+/).filter((_, i, all) => i === 0 || i === all.length - 1).map((word) => [...word][0]?.toUpperCase() ?? "").join("");

/** Who it is and what they may do. What changes an account is behind Manage, because few people need it. */
function OnePerson({ person, me, setOpen }: { person: Person; me: boolean; setOpen: (open: Open) => void }) {
  const { workspace } = useSignedIn();
  const [managing, setManaging] = useState(false);
  const cannotStart = !person.twoStep && TWO_STEP_ROLES.includes(person.role);
  return (
    <li className="person">
      <span className="face" aria-hidden="true">{initials(person.name)}</span>
      <div className="row-main">
        <span className="row-title">{person.name}{me && " (you)"}</span>
        <span className="muted">{person.email}</span>
      </div>
      <div className="person-role"><Tag tone={person.role === "owner" ? "strong" : "plain"}>{roleName(person.role)}</Tag></div>
      <div className="person-state">
        <span>{person.lastSeenAt ? `Last here ${when(person.lastSeenAt, workspace.timeZone)}` : "Hasn't signed in yet"}</span>
        <span className={cannotStart ? "person-stuck" : undefined}>{cannotStart && <Icon name="warn" size={14} />}Two-step sign-in is {person.twoStep ? "on" : cannotStart ? "off, so they can't use Groundroot yet" : "off"}</span>
      </div>
      {!me && (
        <>
          <Button kind="quiet" label={`Manage ${person.name}`} expanded={managing} onClick={() => setManaging(!managing)}>Manage<Icon name="more" size={16} /></Button>
          {managing && (
            <div className="person-manage">
              <Button kind="quiet" label={`Change role of ${person.name}`} onClick={() => setOpen({ kind: "role", person })}>Change role</Button>
              <Button kind="quiet" label={`Reset password of ${person.name}`} onClick={() => setOpen({ kind: "reset", person })}>Reset password</Button>
              {person.twoStep && <Button kind="quiet" label={`Reset two-step sign-in of ${person.name}`} onClick={() => setOpen({ kind: "twoStep", person })}>Reset two-step sign-in</Button>}
              <Button kind="quiet" label={`Sign out ${person.name} everywhere`} onClick={() => setOpen({ kind: "signOut", person })}>Sign out</Button>
              <Button kind="quiet" label={`Remove ${person.name}`} onClick={() => setOpen({ kind: "remove", person })}>Remove</Button>
            </div>
          )}
        </>
      )}
    </li>
  );
}

const article = (role: string) => (/^[aeiou]/.test(role) ? `an ${role}` : `a ${role}`);

function InviteDialog({ onClose, onMade }: { onClose: () => void; onMade: () => void }) {
  const [made, setMade] = useState<{ email: string; link: Returns<"invite"> } | null>(null);
  if (made) return <Dialog key="link" title="Send this link yourself" onClose={onClose}><ShownOnce link={made.link} who={made.email} onClose={onClose} /></Dialog>;
  return (
    <Dialog key="form" title="Invite someone" onClose={onClose}>
      <Form submit="Make the link" busyLabel="Making the link…" onCancel={onClose} onSubmit={async (read) => {
        const email = read("email");
        const link = await call("invite", { body: { email, role: read("role") as Person["role"] } });
        setMade({ email, link });
        onMade();
      }}>
        <Field name="email" label="Their work email" type="email" autoComplete="off" />
        <RadioField name="role" label="Role" options={ROLE_CHOICES} value="reader" />
      </Form>
    </Dialog>
  );
}

function ResetDialog({ person, onClose, onMade }: { person: Person; onClose: () => void; onMade: () => void }) {
  const [link, setLink] = useState<Returns<"resetLink"> | null>(null);
  if (link) return <Dialog key="link" title="Send this link yourself" onClose={onClose}><ShownOnce link={link} who={person.name} onClose={onClose} /></Dialog>;
  return (
    <Dialog key="form" title={`Reset password of ${person.name}?`} onClose={onClose}>
      <Form submit="Make the link" busyLabel="Making the link…" onCancel={onClose} onSubmit={async () => {
        setLink(await call("resetLink", { params: { id: person.id } }));
        onMade();
      }}>
        <p>You get a private link to send them. With it, they choose a new password. Their current one works until then.</p>
      </Form>
    </Dialog>
  );
}

function ShownOnce({ link, who, onClose }: { link: Returns<"invite">; who: string; onClose: () => void }) {
  const { workspace } = useSignedIn();
  const box = useRef<HTMLInputElement>(null);
  const id = useId();
  const [note, setNote] = useState("");
  const url = new URL(link.url, location.origin).href;
  const copy = async () => {
    box.current?.select();
    try {
      await navigator.clipboard.writeText(url);
      setNote("Copied.");
    } catch {
      setNote("Your browser didn't allow copying. The link is selected, so press Ctrl+C, or Command+C on a Mac.");
    }
  };
  return (
    <div className="stack">
      <p>Groundroot doesn't send email. Give the link only to {who}: anyone who has it can use it, once.</p>
      <div className="field">
        <label htmlFor={id}>Private link</label>
        <div className="with-button">
          <input ref={box} id={id} type="text" readOnly value={url} onFocus={(event) => event.currentTarget.select()} aria-describedby={`${id}-hint`} />
          <Button kind="main" onClick={() => void copy()}>Copy</Button>
        </div>
        <p id={`${id}-hint`} className="hint">Works until {when(link.expiresAt, workspace.timeZone)}. We can't show it again after you close this.</p>
        <p role="status">{note}</p>
      </div>
      <div className="actions"><Button onClick={onClose}>Done</Button></div>
    </div>
  );
}
