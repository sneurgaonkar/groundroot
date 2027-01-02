// A made-up Slack for notes by the bot's token. It holds channels and people
// that must never get one, so that a missing check would show.
import { sources } from "../../db/schema.ts";
import { answerWith, db, json, source, type Sent } from "../test-helpers.ts";

/** Put together here, so that no whole token is ever in the code. */
export const TOKEN = ["xoxb", "1234567890", "made".repeat(6)].join("-");
export const SALES = "C0SALES001", MARKETING = "G0MARKET01", SHARED = "C0SHARED01", HALF_SHARED = "C0PENDING1", OLD = "C0ARCHIVED";
export const HOME = "T0QUILL001";
const person = (id: string, more: object = {}) => ({ id: `U0${id}`, team_id: HOME, deleted: false, is_bot: false, is_restricted: false, is_ultra_restricted: false, ...more });
export const PEOPLE: Record<string, object> = {
  "owner@quillmere.example": person("OWNER001"), "editor@quillmere.example": person("EDITOR01"), "reader@quillmere.example": person("READER01"),
  "guest@tern.example": person("GUEST001", { is_restricted: true }), "guest-of-one@tern.example": person("GUEST002", { is_ultra_restricted: true }), "left@quillmere.example": person("LEFT0001", { deleted: true }), "program@quillmere.example": person("BOT00001", { is_bot: true }),
  "elsewhere@tern.example": person("OTHER001", { team_id: "T0TERNCO01", is_stranger: true }), "sister@quillmere.example": person("OTHER002", { team_id: "T0SISTER01" }), "external@tern.example": person("OTHER003", { is_external: true }),
  "unclear@tern.example": { id: "U0UNCLEAR1", team_id: HOME },
};
export const CHANNELS = [
  { id: SALES, name: "sales" }, { id: MARKETING, name: "marketing", is_private: true }, { id: SHARED, name: "tern-and-quillmere", is_ext_shared: true }, { id: HALF_SHARED, name: "soon-shared", is_pending_ext_shared: true }, { id: OLD, name: "old", is_archived: true },
];
export type Posted = { to: string; text: string };

/** `fail` answers in place of Slack. What arrived, and by which person or channel, is in `posted`. */
export function pretendSlack({ fail, channels = CHANNELS }: { fail?: (sent: Sent) => Response | undefined; channels?: object[] } = {}): { sent: Sent[]; posted: Posted[] } {
  const posted: Posted[] = [];
  const sent = answerWith((one) => {
    const failed = fail?.(one);
    if (failed) return failed;
    switch (one.path) {
      case "/api/auth.test": return json({ ok: true, team_id: HOME });
      case "/api/users.conversations": return json({ ok: true, channels, response_metadata: { next_cursor: "" } });
      case "/api/users.lookupByEmail": { const user = PEOPLE[one.url.searchParams.get("email")!]; return json(user ? { ok: true, user } : { ok: false, error: "users_not_found" }); }
      case "/api/conversations.open": return json({ ok: true, channel: { id: one.body.users.replace(/^U0/, "D0") } });
      case "/api/chat.postMessage": posted.push({ to: one.body.channel, text: one.body.text }); return json({ ok: true, ts: "1.000001" });
    }
    throw new Error(one.path);
  });
  return { sent, posted };
}
/** As it is saved right after an owner pasted the token: no channel is picked to be read. */
export const connectApp = async (): Promise<void> => void await db.insert(sources).values({ ...(await source("slack_channels", "direct", { waiting: { key: TOKEN, startedAt: "2027-03-01T10:00:00.000Z" } }, "slack-app")), status: "disconnected" });
