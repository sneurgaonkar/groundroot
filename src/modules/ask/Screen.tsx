// A chat with your own data. Every answer is looked up anew, its values open
// their sources, and the address says which chat is open.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import type { ScreenProps } from "../../core/module.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, Empty, ErrorNote, LateNote, Section, Skeleton } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { asFailure, useAction, useLoad } from "../../web/use.ts";
import { AnswerBody, Copy, DraftLinks, Looked, type Answer, type Turn } from "./answer.tsx";
import { Chats, ToChat } from "./chats.tsx";
import type { Body } from "./output.ts";
import { Saved } from "./saved.tsx";

/** `fresh` is the answer that just came, which takes the focus. */
type Chat = { id: string; title: string; turns: Turn[]; fresh: string | null };
/** `found` is what was looked up, while the AI still writes. */
type Asking = { text: string; slow: boolean; found: Answer | null; stop: () => void };

const SLOW_MS = 8_000;
const TOO_LONG_MS = 100_000;
const FIRST_QUESTIONS = 6;
const FIRST_EXAMPLES = 2;
const HOW = {
  off: ["Typed questions are off.", "The AI is switched off here. The questions below work without it."],
  limit: ["The AI limit is used up.", "Typed questions work again when the limit starts again, or when an owner raises the limit. The questions below are free."],
} as const;

/** Ask as a page. Its address says which chat is open. */
export default function Screen({ body }: ScreenProps<Body>) {
  const [params] = useSearchParams();
  const { state } = useLocation() as { state: { question?: string } | null };
  const navigate = useNavigate();
  const go = useCallback((id: string | null, { replace = false } = {}) => void navigate(id ? `/m/ask?${new URLSearchParams({ chat: id })}` : "/m/ask", { replace, preventScrollReset: true }), [navigate]);
  const question = state?.question;
  // Taken out of the browser's history at once, so that it isn't asked again when the page is loaded again.
  const taken = useCallback(() => void navigate(".", { replace: true, state: null }), [navigate]);
  return <Conversation body={body} wanted={params.get("chat")} go={go} first={question ? { question, time: 0 } : null} onAsked={taken} />;
}

type ConversationProps = {
  body: Body;
  /** The chat to show. null is a new one. */
  wanted: string | null;
  go: (chat: string | null, how?: { replace?: boolean }) => void;
  /** Asked by itself, once for each `time`. */
  first: { question: string; time: number } | null;
  onAsked?: () => void;
  /** Beside another page. The list of chats takes the place of the chat while it is open. */
  panel?: { listing: boolean; onListed: () => void; time: number };
};
export function Conversation({ body, wanted, go, first: asked, onAsked, panel }: ConversationProps) {
  const [ai, setAi] = useState(body.ai);
  useEffect(() => setAi(body.ai), [body.ai]);
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [chat, setChat] = useState<Chat | null>(null);
  /** An older chat that is still coming, or couldn't be opened. */
  const [opening, setOpening] = useState<ApiFailure | "busy" | null>(null);
  const [tries, setTries] = useState(0);
  const saved = useLoad("answers");
  const chats = useLoad("chats");
  const { isOwner, modules, sampleLoaded } = useSignedIn();
  const box = useRef<HTMLTextAreaElement>(null);
  const problem = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLParagraphElement>(null);
  const current = useRef<AbortController>(null);
  const shown = useRef<string | null>(null);
  /** The same question sent again after a lost connection keeps its ID, so that it is answered and kept once. */
  const sent = useRef({ key: "", turn: "" });
  const id = useId();

  useEffect(() => () => current.current?.abort(), []);
  const opened = panel?.time;
  useEffect(() => { if (opened !== undefined) box.current?.focus(); }, [opened]);
  useEffect(() => { if (failure) problem.current?.querySelector<HTMLElement>("[role=alert]")?.focus(); }, [failure]);

  useEffect(() => {
    // Nothing to open: the chat is on the screen, or one that couldn't be opened was left.
    if (wanted === shown.current) { setOpening(null); return; }
    // What was being asked belongs to the chat that was left.
    current.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    shown.current = null;
    setChat(null);
    setFailure(null);
    setOpening(wanted ? "busy" : null);
    if (wanted) {
      call("chat", { params: { id: wanted }, signal }).then((found) => {
        if (signal.aborted) return;
        shown.current = wanted;
        setChat({ ...found, fresh: null });
        setOpening(null);
        requestAnimationFrame(() => bar.current?.focus());
      }, (error) => { if (!signal.aborted) setOpening(asFailure(error)); });
    }
    return () => controller.abort();
  }, [wanted, tries]);

  async function ask(question: string, ready?: Body["ready"][number]["id"]) {
    if (current.current) return; // One question at a time.
    const controller = new AbortController();
    current.current = controller;
    setFieldError(null);
    setFailure(null);
    setAsking({ text: question, slow: false, found: null, stop: () => { controller.abort(); box.current?.focus(); } });
    const slow = setTimeout(() => setAsking((now) => now && { ...now, slow: true }), SLOW_MS);
    const tooLong = setTimeout(() => controller.abort("too long"), TOO_LONG_MS);
    try {
      const { signal } = controller;
      const place = { chat: chat?.id ?? null };
      const key = JSON.stringify([question, ready, place]);
      if (sent.current.key !== key) sent.current = { key, turn: crypto.randomUUID() };
      const where = { ...place, turn: sent.current.turn };
      const { chat: { id: chatId, title }, ...turn } = ready
        ? await call("askReady", { body: { id: ready, ...where }, signal })
        : await call("ask", { body: { question, ...where }, signal, onEarly: (found) => { if (!signal.aborted) setAsking((now) => now && { ...now, found }); } });
      if (signal.aborted) return;
      sent.current = { key: "", turn: "" };
      shown.current = chatId;
      setChat((old) => ({ id: chatId, title, turns: [...(old?.turns ?? []), turn], fresh: turn.id }));
      if (wanted !== chatId) go(chatId, { replace: true });
      if (!ready) setText("");
      void chats.reload();
    } catch (error) {
      if (controller.signal.reason === "too long") setFailure(new ApiFailure("slow", "This is taking too long.", "Try again in a minute, or pick one of the questions that use no AI."));
      else if (!controller.signal.aborted) {
        const why = asFailure(error);
        if (why.code === "ai_off") setAi("off");
        if (why.code === "ai_limit") setAi("limit");
        if (why.fields.question) { setFieldError(why.fields.question); box.current?.focus(); }
        else setFailure(why);
      }
    } finally {
      clearTimeout(slow);
      clearTimeout(tooLong);
      current.current = null;
      setAsking(null);
    }
  }

  // Asked from the box that opens with Command and K. What can't be asked now waits in the field, and is never lost.
  const lastTime = useRef(-1);
  useEffect(() => {
    if (!asked || asked.time === lastTime.current) return;
    lastTime.current = asked.time;
    if (ai !== "on" || current.current) setText(asked.question);
    else void ask(asked.question);
    onAsked?.();
  });

  const connections = modules.find((module) => module.name === "connections" && module.enabled);
  const nothingHere = body.ready.length === 0;
  const free = body.ready.map(({ id: ready, label }): Question => ({ label, free: true, ask: () => void ask(label, ready) }));
  const examples = ai === "on" ? body.examples.map((label): Question => ({ label, free: false, ask: () => void ask(label) })) : [];
  // Mostly the ones that always work, and a few that show what can be typed. Whatever is missing on one side, the other fills up.
  const typed = Math.min(examples.length, Math.max(FIRST_EXAMPLES, FIRST_QUESTIONS - free.length));
  const first = [...free.slice(0, FIRST_QUESTIONS - typed), ...examples.slice(0, typed)];
  const rest = [...free, ...examples].filter((item) => !first.includes(item));
  const talking = chat !== null || asking !== null || opening !== null;
  const chatList = <Chats from={chats} open={chat?.id ?? null} go={(one) => { go(one); panel?.onListed(); }} linked={!panel} onGone={(gone) => { if (gone === chat?.id) go(null, { replace: true }); }} onNamed={(which, title) => setChat((old) => (old?.id === which ? { ...old, title } : old))} />;
  if (panel?.listing) return <div className="ask-side">{chatList}</div>;
  return (
    <div className="ask-page">
      <div className={talking ? "ask-main" : "ask-main start"}>
        {nothingHere && (
          <Empty title="Nothing to ask about yet" action={isOwner && <div className="actions">{connections && <Link className="button main" to="/m/connections">Connect a tool</Link>}{!sampleLoaded && <Link className={`button ${connections ? "" : "main"}`} to="/settings#sample">Try it with sample data</Link>}</div>}>
            Answers come from your own numbers, calls and approved facts. {isOwner ? "Connect a tool first." : "Ask an owner to connect a tool."}
          </Empty>
        )}
        {!nothingHere && ai !== "on" && <LateNote title={HOW[ai][0]}>{HOW[ai][1]}</LateNote>}

        {opening === "busy" && <Skeleton name="this chat" rows={3} />}
        {opening instanceof ApiFailure && (
          <div className="stack">
            <ErrorNote failure={opening.code === "not_found" ? new ApiFailure("not_found", "This chat isn't here.", "It may have been deleted, or it's someone else's.") : opening} retry={opening.code === "not_found" ? undefined : () => setTries((n) => n + 1)} />
            <div className="actions"><ToChat id={null} go={go} linked={!panel} className="button">New chat</ToChat></div>
          </div>
        )}
        {chat && !panel && <div className="chat-bar"><p ref={bar} tabIndex={-1}><span className="hidden">Chat: </span><strong>{chat.title}</strong></p><Link className="button" to="/m/ask"><Icon name="add" size={16} />New chat</Link></div>}
        {chat?.turns.length === 0 && <p className="muted">Nothing is left in this chat. Ask something new, or delete it under Your chats.</p>}
        {chat?.turns.map((turn) => <Shown key={turn.id} turn={turn} fresh={turn.id === chat.fresh} listed={!panel} onSaved={() => void saved.reload()} />)}

        <div role="status">
          {asking && (
            <div className="asking">
              <p className="bubble">{asking.text}</p>
              <p className="looking">{asking.found ? "This is what we looked up. The AI is still checking that it answers your question, and writing it out." : asking.slow ? "Still working. The AI is slower than usual." : "Looking it up…"}</p>
            </div>
          )}
        </div>
        {/* Outside the status above, so that a screen reader isn't read the same numbers twice. */}
        {asking?.found && <div className="answer early"><div className="answer-card"><AnswerBody answer={asking.found} /></div></div>}
        {asking && <div className="actions"><Button onClick={asking.stop}>Stop</Button></div>}
        <div ref={problem}>{failure && <ErrorNote failure={failure} />}</div>

        {!nothingHere && ai === "on" && opening === null && (
          <form className="ask-form" noValidate onSubmit={(event) => { event.preventDefault(); void ask(text); }}>
            {!talking && <h2>What do you want to know?</h2>}
            <div className="ask-box">
              <label htmlFor={id} className="hidden">{chat ? "Ask a follow-up" : "Your question"}</label>
              <textarea
                placeholder={chat ? "Ask a follow-up" : "Ask about your numbers, calls or facts"}
                ref={box} id={id} name="question" rows={2} maxLength={500} value={text} autoComplete="off"
                aria-describedby={`${id}-hint${fieldError ? ` ${id}-error` : ""}`} aria-invalid={fieldError ? true : undefined}
                onChange={(event) => setText(event.target.value)}
                // Enter sends, as in a chat. Shift and Enter makes a new line. While a word is still being composed, Enter only picks it.
                onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form!.requestSubmit(); } }}
              />
              <button type="submit" className="button main send" aria-label={asking ? "Looking it up…" : "Ask"} aria-disabled={asking !== null || undefined}><Icon name="send" size={20} /></button>
            </div>
            {fieldError && <p id={`${id}-error`} className="field-error">{fieldError}</p>}
            <p id={`${id}-hint`} className="hint">{panel ? "Press Enter to ask." : chat ? "Press Enter to ask. Short works too, such as “and the month before?”. Every answer is looked up again." : "Press Enter to ask. You can follow up on the answer afterwards."}</p>
          </form>
        )}

        {!nothingHere && opening === null && (!chat || ai !== "on") && (
          <Section open title="Good questions to start with" note={examples.length > 0 ? "The ones marked “No AI” always work. The others use a little AI." : "These use no AI. They always work."}>
            <Questions items={first} mark={examples.length > 0} />
            {rest.length > 0 && (
              <details className="more">
                <summary>More questions</summary>
                <Questions items={rest} mark={examples.length > 0} />
              </details>
            )}
          </Section>
        )}
        {!panel && <Saved from={saved} />}
      </div>
      {!panel && <div className="ask-side">{chatList}</div>}
    </div>
  );
}

type Question = { label: string; free: boolean; ask: () => void };
const Questions = ({ items, mark }: { items: Question[]; mark: boolean }) => (
  <ul className="starters">{items.map((item) => <li key={item.label}><button type="button" className="starter" onClick={item.ask}>{item.label}</button>{mark && item.free && <> <span className="no-ai">No AI</span></>}</li>)}</ul>
);

/** One question and its answer. When it just came, focus moves to its question, so a screen reader starts reading there. */
function Shown({ turn: { id, answer, sealed, reading, looked }, fresh, listed, onSaved }: { turn: Turn; fresh: boolean; /** The saved answers stand under the chat. */ listed: boolean; onSaved: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [saved, setSaved] = useState(false);
  const { busy, failure, run } = useAction();
  const headingId = useId();
  useEffect(() => { if (fresh) heading.current?.focus(); }, [fresh]);
  const worthKeeping = (answer.kind === "answer" || answer.kind === "plain") && !answer.page?.draft;
  return (
    <article className="answer" aria-labelledby={headingId}>
      <h2 id={headingId} ref={heading} tabIndex={-1}>{answer.question}</h2>
      {reading && <p className="muted">I read this as: {reading}</p>}
      <div className="answer-card">
        <AnswerBody answer={answer} />
        <Looked looked={looked} />
        {failure && <ErrorNote failure={failure} />}
        {worthKeeping && (
          <>
            <DraftLinks id={id} answer={answer} />
            <div className="actions">
              {saved
                ? <p className="muted" role="status">{listed ? "Saved. It's in the list below." : "Saved. You find it when you open Ask as a page."}</p>
                : <Button kind="quiet" busy={busy} busyLabel="Saving…" onClick={() => void run(() => call("saveAnswer", { body: { sealed } })).then((ok) => { if (ok) { setSaved(true); onSaved(); } })}><Icon name="keep" size={16} />Save</Button>}
              <Copy answer={answer} />
            </div>
          </>
        )}
      </div>
    </article>
  );
}
