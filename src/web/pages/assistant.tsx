// Someone's own AI assistant: the owner's yes, how to connect, who is connected, and personal keys.
import { useState, type ReactNode } from "react";
import { KEY_DAYS } from "../../core/api/assistant.ts";
import type { Returns } from "../../core/contract.ts";
import { call } from "../api.ts";
import { CopyField } from "../copy-field.tsx";
import { address, knock } from "../door.ts";
import { Field, Form, PasswordField, SelectField } from "../form.tsx";
import { dayOf, when } from "../format.ts";
import { Icon } from "../icons.tsx";
import { Button, Confirm, Dialog, Empty, ErrorNote, focusTitle, Load, PageHead, Section } from "../parts.tsx";
import { CanRead } from "../reads.tsx";
import { useSignedIn } from "../session.tsx";
import { useAction, useLoad } from "../use.ts";

type View = Returns<"assistant">;
type Key = View["keys"][number] & { person?: string };
type Connected = View["connected"][number] & { person?: string };
type Open = { kind: "make" | "on" | "off" } | { kind: "end"; key: Key } | { kind: "disconnect"; one: Connected } | null;

export default function AssistantPage() {
  const { say } = useSignedIn();
  const view = useLoad("assistant");
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const done = async (message: string) => { say(message); await view.reload(); setTimeout(focusTitle); };
  const turn = async (on: boolean) => { await call("switchAssistant", { body: { on } }); await done(on ? "AI assistants are on. Now connect yours." : "AI assistants are off. None can read anything until you turn them on again."); };
  return (
    <>
      <PageHead title="Your AI assistant" lead="Ask Claude, ChatGPT or another assistant about your numbers, facts, quotes and accounts. It reads what you can read here, and can't change anything." />
      <Load from={view} name="your AI assistant">
        {(data) => <Body data={data} open={setOpen} reload={view.reload} />}
      </Load>

      {open?.kind === "make" && <MakeKey onClose={close} onMade={() => void view.reload()} />}
      {open?.kind === "on" && (
        <Confirm title="Turn on AI assistants?" yes="Turn them on" busyLabel="Turning on…" onClose={close} onYes={() => turn(true)}>
          <p>Everyone here can then connect an assistant of their own. What they ask it for goes to the company behind that assistant, such as Anthropic or OpenAI. That can include what customers said, and names of companies.</p>
          <p>Only turn this on if your company lets people use those assistants with its data. You can turn it off at any time.</p>
        </Confirm>
      )}
      {open?.kind === "off" && (
        <Confirm title="Turn off AI assistants?" yes="Turn them off" busyLabel="Turning off…" onClose={close} onYes={() => turn(false)}>
          <p>No assistant can read anything from here on. Keys and connected assistants stay, and work again if you turn this back on. What an assistant has already read stays with the company behind it.</p>
        </Confirm>
      )}
      {open?.kind === "end" && (
        <Confirm title={`End the key “${open.key.label}”?`} yes="End it" busyLabel="Ending…" danger onClose={close} onYes={async () => { await call("endKey", { params: { id: open.key.id } }); await done("The key has ended."); }}>
          <p>The assistant that uses it can't read anything from here on. This can't be undone, but {open.key.person ? `${open.key.person} can` : "you can"} make a new key at any time.</p>
        </Confirm>
      )}
      {open?.kind === "disconnect" && (
        <Confirm title={`Disconnect ${open.one.host}?`} yes="Disconnect it" busyLabel="Disconnecting…" danger onClose={close} onYes={async () => { await call("endConnected", { params: { id: open.one.id } }); await done("The assistant is disconnected."); }}>
          <p>It can't read anything from here on. {open.one.person ? `${open.one.person} can` : "You can"} connect it again at any time. What it has already read stays with the company behind it.</p>
        </Confirm>
      )}
    </>
  );
}

const Reads = () => (
  <Section title="What it can read" id="reads">
    <CanRead />
    <p className="muted">What you ask for goes to the company behind your assistant, under your agreement with them. Customers' words are marked as quotes, so that an assistant doesn't take them for orders. That helps, but no assistant is perfect at it: be careful with one that can also send or delete things elsewhere.</p>
  </Section>
);

function Body({ data: { on, keys, others, connected, othersConnected }, open, reload }: { data: View; open: (what: Open) => void; reload: () => Promise<unknown> }) {
  const { isOwner } = useSignedIn();
  return (
    <>
      {!on && (isOwner ? (
        <Empty icon="/assistant" title="AI assistants are off" action={<div className="actions"><Button kind="main" onClick={() => open({ kind: "on" })}>Turn on AI assistants</Button></div>}>
          Nobody's assistant can read anything until you turn this on for the workspace.
        </Empty>
      ) : (
        <Empty icon="/assistant" title="AI assistants are off">An owner of this workspace can turn them on. After that, you connect yours here.</Empty>
      ))}
      <div className="columns">
        <div>
          {on && <Connect reload={reload} />}
          {(on || connected.length > 0) && (
            <Section title="Your connected assistants" id="connected" note="Each one reads as you. If you sign out everywhere, or change your password or two-step sign-in, they are all disconnected.">
              {connected.length === 0 ? <p className="muted">None yet. Once you press Allow for one, it shows here.</p> : <Programs programs={connected} open={open} />}
            </Section>
          )}
          {(on || keys.length > 0) && (
            <Section title="Your keys" id="keys" note="Only for an assistant that can't sign in, such as Claude Code, Cursor or Codex. A key lets one assistant read as you, and ends when you sign out everywhere or change your password or two-step sign-in." aside={on && <Button onClick={() => open({ kind: "make" })}>Make a key</Button>}>
              {keys.length === 0 ? <p className="muted">No keys. Most people don't need one.</p> : <Keys keys={keys} open={open} />}
            </Section>
          )}
          {othersConnected.length > 0 && (
            <Section title="Everyone else's connected assistants" id="others-connected">
              <Programs programs={othersConnected} open={open} />
            </Section>
          )}
          {isOwner && (on || others.length > 0) && (
            <Section title="Everyone else's keys" id="others" note="You see who has one, never the key itself.">
              {others.length === 0 ? <p className="muted">Nobody else has a key.</p> : <Keys keys={others} open={open} />}
            </Section>
          )}
          {isOwner && on && (
            <Section title="For the whole workspace" id="switch" note="Turn this off to stop every assistant at once.">
              <div className="actions"><Button onClick={() => open({ kind: "off" })}>Turn off AI assistants</Button></div>
            </Section>
          )}
        </div>
        <div><Reads /></div>
      </div>
    </>
  );
}

function Keys({ keys, open }: { keys: Key[]; open: (what: Open) => void }) {
  const { workspace: { timeZone } } = useSignedIn();
  return (
    <ul className="rows key-rows">
      {keys.map((key) => (
        <li key={key.id}>
          <span className="tile small"><Icon name="/assistant" size={16} /></span>
          <div className="row-main">
            <span className="row-title">{key.label}</span>
            <span className="muted">{key.person && `${key.person}. `}Ends in <code>{key.lastFour}</code>. {key.over ? `It ran out on ${dayOf(key.expiresAt, timeZone)}, so it no longer works` : `Works until ${dayOf(key.expiresAt, timeZone)}`}</span>
            <span className="muted">{key.lastUsedAt ? `Last used ${when(key.lastUsedAt, timeZone)}` : "Not used yet"}</span>
          </div>
          <div className="row-aside"><Button kind="quiet" label={`End the key ${key.label}${key.person ? ` of ${key.person}` : ""}`} onClick={() => open({ kind: "end", key })}>End</Button></div>
        </li>
      ))}
    </ul>
  );
}

function Programs({ programs, open }: { programs: Connected[]; open: (what: Open) => void }) {
  const { workspace: { timeZone } } = useSignedIn();
  return (
    <ul className="rows key-rows">
      {programs.map((one) => (
        <li key={one.id}>
          <span className="tile small"><Icon name="/assistant" size={16} /></span>
          <div className="row-main">
            <span className="row-title">{one.host}</span>
            <span className="muted">{one.person && `${one.person}. `}Calls itself “{one.name}”. Connected {when(one.since, timeZone)}</span>
            <span className="muted">{one.lastUsedAt ? `Last used ${when(one.lastUsedAt, timeZone)}` : "Not used yet"}</span>
          </div>
          <div className="row-aside"><Button kind="quiet" label={`Disconnect ${one.host}${one.person ? ` of ${one.person}` : ""}`} onClick={() => open({ kind: "disconnect", one })}>Disconnect</Button></div>
        </li>
      ))}
    </ul>
  );
}

const DAY_WORDS: Record<(typeof KEY_DAYS)[number], string> = { 90: "90 days", 30: "30 days", 365: "1 year, the longest" };

function MakeKey({ onClose, onMade }: { onClose: () => void; onMade: () => void }) {
  const { person, workspace } = useSignedIn();
  const [made, setMade] = useState<Returns<"makeKey"> | null>(null);
  if (made) {
    return (
      <Dialog key="made" title="Copy your key now" onClose={onClose}>
        <div className="stack">
          <p>Paste it into your assistant, and nowhere else. Whoever has it can read what you can read here.</p>
          <CopyField label="Your key" value={made.key} hint={`Works until ${when(made.expiresAt, workspace.timeZone)}. We can't show it again after you close this.`} main />
          <CopyField label="The address it goes with" value={address()} />
          <div className="actions"><Button onClick={onClose}>Done</Button></div>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog key="form" title="Make a key" onClose={onClose}>
      <Form submit="Make the key" busyLabel="Making the key…" onCancel={onClose} onSubmit={async (read) => {
        setMade(await call("makeKey", { body: { label: read("label"), days: Number(read("days")), password: read("password") } }));
        onMade();
      }}>
        <Field name="label" label="What is it for?" autoComplete="off" hint="Such as Claude on my laptop. One key for each assistant, so that you can end one alone." />
        <SelectField name="days" label="Works for" options={KEY_DAYS.map((days) => ({ value: String(days), label: DAY_WORDS[days] }))} value={String(KEY_DAYS[0])} />
        <input type="text" name="username" autoComplete="username" value={person.email} readOnly hidden />
        <PasswordField name="password" label="Your password" hint="So that nobody can make one on a screen you left open." />
      </Form>
    </Dialog>
  );
}

const Code = ({ children }: { children: string }) => <pre className="snippet"><code>{children}</code></pre>;

const TEST = "What can you read in Groundroot?";

function Connect({ reload }: { reload: () => Promise<unknown> }) {
  const at = address();
  // Checked in each maker's own help on Jan 2, 2027. See docs/assistant.md.
  const clients: [name: string, steps: ReactNode[], after?: ReactNode][] = [
    ["Claude", [
      <>In Claude on the web or the desktop, open <strong>Customize</strong>, then <strong>Connectors</strong>. Press <strong>Add</strong>, then <strong>Add custom connector</strong>.</>,
      <>Paste the address from above. Keep the way to sign in that Claude found, and press <strong>Add</strong>.</>,
      <>Press <strong>Connect</strong>. A page of Groundroot opens. Check that it says <strong>claude.ai</strong>, then press <strong>Allow</strong>.</>,
      <>In a chat, ask: “{TEST}” It works on your phone too from then on.</>,
    ], <p><strong>On a Team or Enterprise plan,</strong> an owner of your Claude organization adds the address once, under <strong>Organization settings, Connectors</strong>. Then each of you presses <strong>Connect</strong> and signs in here, and gets answers for your own role. Nobody should choose API key there: everyone would read as one person.</p>],
    ["ChatGPT", [
      <>In ChatGPT on the web, open <strong>Plugins</strong>. Press the plus button, then <strong>Add custom MCP server</strong>.</>,
      <>Type Groundroot as the name, paste the address from above under <strong>Connection</strong>, and choose <strong>OAuth</strong> as the way to sign in.</>,
      <>Read ChatGPT's warning, tick the box and press <strong>Create as a plugin</strong>.</>,
      <>A page of Groundroot opens. Check that it says <strong>chatgpt.com</strong>, then press <strong>Allow</strong>.</>,
      <>In a new chat, type @, pick Groundroot, and ask: “{TEST}”</>,
    ], <p>OpenAI names the Pro, Business, Enterprise and Edu plans for this. On Business, an admin or owner adds it, and each of you signs in here.</p>],
    ["Claude Code", [
      <>Press <strong>Make a key</strong>, below.</>,
      <>Run this in your terminal, with your key in place of YOUR_KEY:<Code>{`claude mcp add --scope user --transport http groundroot ${at} --header "Authorization: Bearer YOUR_KEY"`}</Code></>,
      <>Start Claude Code and type <code>/mcp</code>. Groundroot shows as connected.</>,
    ]],
    ["Cursor", [
      <>Press <strong>Make a key</strong>, below.</>,
      <>Open the file <code>.cursor/mcp.json</code> in your home folder. Make it if it isn't there.</>,
      <>Put this in it, with your key in place of YOUR_KEY:<Code>{JSON.stringify({ mcpServers: { groundroot: { url: at, headers: { Authorization: "Bearer YOUR_KEY" } } } }, null, 2)}</Code></>,
      <>If the file already lists other servers, add only the groundroot part to them. Then close Cursor and open it again.</>,
    ]],
    ["Codex", [
      <>Press <strong>Make a key</strong>, below.</>,
      <>Add this to the file <code>.codex/config.toml</code> in your home folder:<Code>{`[mcp_servers.groundroot]\nurl = "${at}"\nbearer_token_env_var = "GROUNDROOT_KEY"`}</Code></>,
      <>Save your key in an environment variable named <code>GROUNDROOT_KEY</code>, then start Codex.</>,
    ]],
    ["Another assistant", [<>Look for a place to add a custom connector or a remote MCP server, and paste the address. If it opens a page of Groundroot, sign in there. If it asks for a request header instead, make a key: the header is <code>Authorization</code>, and its value is the word Bearer, a space, then your key.</>]],
  ];
  return (
    <Section title="Connect your assistant" id="connect" note="Paste this address into your assistant. It then opens a page of Groundroot, where you press Allow.">
      <CopyField label="Address" value={at} main />
      <div className="clients">
        {clients.map(([name, steps, after]) => (
          <details key={name} className="more">
            <summary>{name}</summary>
            <div className="stack">
              {steps.length > 1 ? <ol className="steps">{steps.map((step, i) => <li key={i}>{step}</li>)}</ol> : <p>{steps[0]}</p>}
              {after}
            </div>
          </details>
        ))}
      </div>
      <p className="muted">We built this to what each maker says. Nobody has tried these with a real account yet, so a step may read a little differently.</p>
      <Test reload={reload} />
    </Section>
  );
}

const GUIDE = "https://github.com/sneurgaonkar/groundroot/blob/main/docs/assistant.md";

/** Asks the address as an assistant would. What it can't know, it says. */
function Test({ reload }: { reload: () => Promise<unknown> }) {
  const test = useAction();
  const [passed, setPassed] = useState(false);
  return (
    <div className="stack">
      <div className="actions"><Button busy={test.busy} busyLabel="Testing…" onClick={() => { setPassed(false); void test.run(async () => { await knock(); await reload(); setPassed(true); }); }}>Test the connection</Button></div>
      <div role="status">
        {passed && <div className="note"><Icon name="good" /><p><strong>The address works, and it tells assistants where to sign in.</strong> This asked from your browser. Your assistant asks from its own company's computers, and “Last used” below shows when it got through.</p></div>}
      </div>
      {test.failure && <ErrorNote failure={test.failure} />}
      {(passed || test.failure) && <p>Still stuck? <a href={GUIDE} target="_blank" rel="noopener noreferrer">The guide<span className="hidden"> (opens a new tab)</span></a> has your own domain, what to allow in Cloudflare, and what each message means.</p>}
    </div>
  );
}
