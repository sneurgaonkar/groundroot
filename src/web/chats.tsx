// The part of Settings about chats with Ask: how long they stay. What is in them is nobody's business but their person's.
import { useState } from "react";
import { CHAT_DAYS } from "../core/api/ask.ts";
import { call } from "./api.ts";
import { Field, Form } from "./form.tsx";
import { plural } from "./format.ts";
import { Confirm, Load, Section } from "./parts.tsx";
import { useSignedIn } from "./session.tsx";
import { useLoad } from "./use.ts";

export function ChatSettings() {
  const { say } = useSignedIn();
  const state = useLoad("chatDays");
  const [asking, setAsking] = useState<{ days: number; older: number } | null>(null);
  const keep = async (days: number) => {
    await call("keepChats", { body: { days } });
    await state.reload();
    say(`Chats are deleted ${plural(days, "day")} after their last question.`);
  };
  return (
    <Section title="Chats with Ask" id="chats" note="Only the person who asked can open a chat. You can't either.">
      <Load from={state} name="the setting for chats" rows={1}>
        {({ days: kept }) => (
          <Form key={kept} submit="Save days" busyLabel="Saving…" onSubmit={async (read) => {
            const days = Number(read("days"));
            // Fewer days delete something tonight, so the person hears how much first.
            const older = Number.isInteger(days) && days < kept && days >= CHAT_DAYS.min ? (await call("chatDays", { query: { days: String(days) } })).older : 0;
            if (older > 0) setAsking({ days, older });
            else await keep(days);
          }}>
            <Field name="days" type="number" inputMode="numeric" label="Delete a chat this many days after its last question" min={CHAT_DAYS.min} max={CHAT_DAYS.max} defaultValue={kept} hint={`From ${CHAT_DAYS.min} to ${CHAT_DAYS.max}. Answers that someone saved stay until they delete them.`} />
          </Form>
        )}
      </Load>
      {asking && (
        <Confirm title={`Delete ${plural(asking.older, "chat")} tonight?`} yes={`Keep ${plural(asking.days, "day")} and delete`} busyLabel="Saving…" danger onClose={() => setAsking(null)} onYes={() => keep(asking.days)}>
          <p>Across your team, nobody has gone on with {plural(asking.older, "chat")} for more than {plural(asking.days, "day")}. Tonight {asking.older === 1 ? "it goes" : "they go"} for good. The people who had them aren't told.</p>
        </Confirm>
      )}
    </Section>
  );
}
