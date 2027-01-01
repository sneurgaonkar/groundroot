// Setting up the Brain: one address to start with, and how far the reading is.
// The first page after setup and the Brain page share it.
import { useEffect, useRef, useState } from "react";
import type { Returns } from "../core/contract.ts";
import { call, checkFields, ApiFailure } from "./api.ts";
import { CheckField, Field, Form } from "./form.tsx";
import { plural } from "./format.ts";
import { Icon } from "./icons.tsx";
import { LateNote } from "./parts.tsx";
import { useSignedIn } from "./session.tsx";
import { useLoad, type Loaded } from "./use.ts";

export type Learn = Returns<"learn">;
export type Run = NonNullable<Learn["run"]>;
const POLL_MS = 4_000;
/** Asks again every few seconds while it reads, and not while nobody is looking. */
export function useLearn(on: boolean): Loaded<Learn> {
  const loaded = useLoad("learn", undefined, undefined, on);
  const { data, busy, reload } = loaded;
  const asking = useRef(busy);
  asking.current = busy;
  const running = data?.run?.state === "running";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible" && !asking.current) void reload(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [running, reload]);
  return loaded;
}

const KINDS = ".pdf,.docx,.pptx,.odt,.md,.markdown,.txt,.html,.htm,.zip";
const MOST_BYTES = 10_000_000;

export function LearnForm({ learn, submit, onStarted, onCancel }: { learn: Learn; submit: string; onStarted: () => Promise<void> | void; onCancel?: () => void }) {
  const { sampleLoaded } = useSignedIn();
  const [files, setFiles] = useState<File[]>([]);
  // A file that is there already isn't sent again when something else has to be changed first.
  const sent = useRef(new Map<File, string>());
  if (learn.ai !== "on") {
    return (
      <LateNote title={learn.ai === "off" ? "Groundroot can't read your website while the AI is off." : "This month's AI limit is used up, so Groundroot can't read your website now."}>
        {learn.ai === "off" ? "An owner can switch it on in Cloudflare, with a monthly limit in the setting AI_MONTHLY_LIMIT_USD." : "It is back next month. To use it sooner, an owner can raise AI_MONTHLY_LIMIT_USD in Cloudflare."} You can add facts by hand until then.
      </LateNote>
    );
  }
  return (
    <Form submit={submit} busyLabel={files.length > 0 ? "Sending your files…" : "Starting…"} onCancel={onCancel} onSubmit={async (read) => {
      const large = files.find((file) => file.size > MOST_BYTES);
      if (large) throw checkFields({ files: `${large.name} is larger than 10 MB. Leave it out, or split it.` });
      if (files.length > 20) throw checkFields({ files: "Choose 20 files or fewer. You can add more afterwards." });
      for (const file of files) {
        if (sent.current.has(file)) continue;
        try {
          sent.current.set(file, (await call("uploadToLearn", { file, query: { name: file.name } })).id);
        } catch (error) {
          if (error instanceof ApiFailure && /^(learn_file|import)_/.test(error.code)) throw checkFields({ files: `${file.name}: ${error.what} ${error.next}` });
          throw error;
        }
      }
      try {
        await call("startLearning", { body: { website: read("website"), docs: read("docs"), files: files.map((file) => sent.current.get(file)!), teamOnly: read("teamOnly") === "yes", web: read("web") === "yes" } });
      } catch (error) {
        if (error instanceof ApiFailure && error.code === "learn_file_gone") sent.current.clear();
        throw error;
      }
      await onStarted();
    }}>
      {sampleLoaded && <LateNote title="The sample company is still here.">Its facts would mix with yours. Remove it in Settings first.</LateNote>}
      <Field name="website" label="Your website" placeholder="yourcompany.com" defaultValue={learn.website ?? ""} inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} />
      <Field name="docs" label="Help docs or public wiki (optional)" placeholder="help.yourcompany.com" hint="The first page of it. Everything below that address is read." inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} />
      <Field name="files" label="Files (optional)" type="file" multiple accept={KINDS} hint="PDF, Word, PowerPoint or text, such as a sales deck or FAQ. For Notion or another wiki, add the .zip it exports." onChange={(event) => setFiles([...event.target.files ?? []])} />
      {files.length > 0 && <CheckField name="teamOnly" label="Keep what is in the files inside the team" checked hint="Facts from them won't be used in texts for customers." />}
      <CheckField name="web" label="Also look at what others say about you and your competitors" checked hint="Only your company's name, its kind of product and your competitors' names go to a web search." />
    </Form>
  );
}

const NAMES: Record<Run["parts"][number]["part"], { title: string; unit: [one: string, more: string] }> = {
  website: { title: "Your website", unit: ["page", "pages"] }, docs: { title: "Help docs", unit: ["page", "pages"] },
  files: { title: "Files", unit: ["file", "files"] }, web: { title: "Other websites", unit: ["search", "searches"] },
};
function stateOf({ part, state, read, total }: Run["parts"][number]): string {
  const [one, more] = NAMES[part].unit;
  if (state === "waiting") return "Waiting";
  if (state === "skipped") return read > 0 ? `Stopped after ${plural(read, one, more)}` : "Not read";
  if (state === "reading") return total === 0 ? "Looking for pages…" : `${read} of ${plural(total, one, more)}`;
  return plural(total, one, more);
}

/** Each place it reads, with how far it is and what couldn't be read. */
export function Parts({ run }: { run: Run }) {
  return (
    <ul className="sources-read">
      {run.parts.map((part) => (
        <li key={part.part} className={part.state}>
          <Icon name={part.state === "done" ? "good" : part.state === "skipped" ? "warn" : "later"} />
          <div>
            <p><strong>{NAMES[part.part].title}</strong> <span className="muted">{part.about}</span></p>
            {part.notes.map((note) => <p key={note} className="muted">{note}</p>)}
          </div>
          <span className="read-state">{stateOf(part)}</span>
        </li>
      ))}
    </ul>
  );
}
