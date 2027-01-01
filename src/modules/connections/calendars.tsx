// Which calendars to read, typed by address, and the way without Google: a
// calendar saved as a file.
import { useId, useState } from "react";
import { API, type Returns } from "../../core/contract.ts";
import { ApiFailure, call, checkFields } from "../../web/api.ts";
import { Form, TextAreaField } from "../../web/form.tsx";
import { bytes, plural } from "../../web/format.ts";
import { Button, LateNote, Load } from "../../web/parts.tsx";
import { useLoad } from "../../web/use.ts";
import { Shares, keyHelp, LetIn, Out, Step, type Next } from "./connect.tsx";
import { secretWord } from "./words.ts";
import type { ToolShown } from "./output.ts";

type CalendarsProps = { tool: ToolShown; id: string; go: (next: Next) => Promise<void>; onClose: () => void };
export function Calendars({ tool, id, go, onClose }: CalendarsProps) {
  const saved = useLoad("calendars", { params: { id } });
  return (
    <Step title="Share the calendars, then add them">
      <p>{tool.choice!.help}</p>
      <Load from={saved} name="your calendars" rows={3}>
        {({ email, calendars }) => (
          <>
            {email && <LetIn email={email} help={keyHelp(tool)} />}
            <List id={id} calendars={calendars} go={go} onClose={onClose} />
          </>
        )}
      </Load>
    </Step>
  );
}

function List({ id, calendars, go, onClose }: Pick<CalendarsProps, "id" | "go" | "onClose"> & Pick<Returns<"calendars">, "calendars">) {
  const missing = calendars.filter((one) => !one.shared).map((one) => one.address);
  return (
    <>
      {missing.length > 0 && <LateNote title={missing.length === 1 ? "One calendar can't be read right now." : `${missing.length} calendars can't be read right now.`}>{missing.join(", ")}. Ask each person to share it again, or take the address off the list.</LateNote>}
      <Form submit="Save" busyLabel="Checking the calendars…" onCancel={onClose} onSubmit={async (read) => {
        const lines = read("calendars").split(/[\s,;]+/).filter(Boolean);
        const checked = API.saveCalendars.body.safeParse({ calendars: lines });
        if (!checked.success) {
          const { path, message } = checked.error.issues[0]!;
          throw checkFields({ calendars: typeof path[1] === "number" ? `Number ${path[1] + 1} in your list isn't a full email address.` : message });
        }
        await go(await call("saveCalendars", { params: { id }, body: checked.data }));
      }}>
        <TextAreaField name="calendars" label="Calendars to read" defaultValue={calendars.map((one) => one.address).join("\n")} autoCapitalize="none" spellCheck={false}
          hint="One address on each line. A person's calendar has the same address as their email. Add only people who agreed to it." />
      </Form>
    </>
  );
}

const GUIDES = [
  { title: "Google Calendar, on a computer", text: "Point to your calendar, press the three dots, and open Settings and sharing. Under Calendar settings, press Export calendar. If you get a .zip file, open it: the .ics file is inside.", link: "https://support.google.com/calendar/answer/37111" },
  { title: "Outlook for Windows, the classic version", text: "Open Calendar, then File and Save Calendar. Under More Options, choose a date range that covers this week and the next two, and under Detail choose Full details.", link: null },
  { title: "Calendar on a Mac", text: "Pick the calendar, then open File, Export, Export.", link: null },
];

export function CalendarFile({ tool, refresh, onClose }: { tool: ToolShown; refresh: () => Promise<void>; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [done, setDone] = useState<Returns<"uploadCalendar"> | null>(null);
  const id = useId();
  if (done) {
    return (
      <Step key="done" at={1} title="Your calendar is in">
        <p>{plural(done.meetings, "meeting")} with someone from outside, from the last week to the next two. {done.matched === done.meetings ? "Each one is with a company Groundroot knows." : `${done.matched} of them ${done.matched === 1 ? "is" : "are"} with a company Groundroot knows. The others get no brief, because it never guesses who a meeting is with.`}</p>
        <p>A file doesn't update by itself. Upload a new one each week, or when a meeting changes.</p>
        <div className="actions"><Button kind="main" onClick={onClose}>Done</Button></div>
      </Step>
    );
  }
  return (
    <Step title="Choose a calendar file">
      <Form submit="Upload" busyLabel="Reading the calendar…" onCancel={onClose} onSubmit={async () => {
        if (!file) throw new ApiFailure("no_file", "No file is chosen yet.", "Choose a file that ends in .ics, then upload it.");
        const now = tool.connection;
        // Until the file is in, whatever is in use now stays in use.
        const source = now ? now.id : (await call("connect", { body: { kind: tool.kind, route: "csv" } })).id;
        try {
          setDone(await call("uploadCalendar", { params: { id: source }, file }));
        } finally {
          await refresh();
        }
      }}>
        <div className="drop">
          <label htmlFor={id}>Calendar file</label>
          <input id={id} type="file" accept=".ics,text/calendar" aria-describedby={`${id}-hint`} onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
          <p id={`${id}-hint`} className="hint">Its name ends in .ics. Groundroot reads titles, times and who is invited, from the last week to the next two. It leaves out private and all-day entries, and doesn't keep the file.</p>
          {file && <p role="status">Ready: <strong>{file.name}</strong>, {bytes(file.size)}</p>}
        </div>
        {tool.connection?.route === "direct" && tool.connection.state !== "disconnected" && <LateNote title={`This replaces the connection with a ${secretWord(tool)}.`}>Groundroot forgets the {secretWord(tool)}{tool.choice && " and the list of calendars"}. Meetings then change only when you upload a newer file.</LateNote>}
      </Form>
      <Shares tool={tool} route="csv" />
      <div>
        <h3>How to save your calendar as a file</h3>
        {GUIDES.map(({ title, text, link }) => (
          <details key={title} className="more"><summary>{title}</summary><div className="stack"><p>{text}</p>{link && <p><Out to={link}>Read the official guide</Out></p>}</div></details>
        ))}
      </div>
    </Step>
  );
}
