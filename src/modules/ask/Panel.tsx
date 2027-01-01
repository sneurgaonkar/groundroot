// Ask beside another page. The page stays where it is, and so does the chat
// when someone moves on to the next page.
import { useCallback, useState } from "react";
import type { AskPanelProps } from "../../core/module.ts";
import { Icon } from "../../web/icons.tsx";
import { Empty, Load } from "../../web/parts.tsx";
import { useLoad } from "../../web/use.ts";
import type { Body } from "./output.ts";
import { Conversation } from "./Screen.tsx";

export default function Panel({ question, time, onClose, onLarge }: AskPanelProps) {
  const page = useLoad("module", { params: { name: "ask" } });
  const [chat, setChat] = useState<string | null>(null);
  const [listing, setListing] = useState(false);
  // A question from outside starts a chat of its own.
  const [seen, setSeen] = useState(time);
  if (time !== seen) { setSeen(time); setListing(false); if (question) setChat(null); }
  const go = useCallback((id: string | null) => setChat(id), []);
  return (
    <div className="ask-beside" onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented && !(event.target as Element).closest("dialog")) onClose(); }}>
      <div className="ask-top">
        <button type="button" className="button quiet" aria-expanded={listing} onClick={() => setListing(!listing)}>{listing ? "Back to the chat" : "Your chats"}<Icon name={listing ? "close" : "more"} size={14} /></button>
        <div className="ask-tools">
          <button type="button" className="button quiet" aria-label="New chat" title="New chat" onClick={() => { setChat(null); setListing(false); }}><Icon name="add" size={16} /></button>
          <button type="button" className="button quiet" aria-label="Open as a page" title="Open as a page" onClick={() => onLarge(chat)}><Icon name="bigger" size={16} /></button>
          <button type="button" className="button quiet" aria-label="Close Ask AI" title="Close" onClick={onClose}><Icon name="close" size={16} /></button>
        </div>
      </div>
      <div className="ask-body">
        <Load from={page} name="Ask" rows={3}>
          {(data) => data.state === "needs_data"
            ? <Empty title="Nothing to ask about yet">Answers come from your own numbers, calls and approved facts. They fill in once a tool is connected.</Empty>
            : <Conversation body={data.body as Body} wanted={chat} go={go} first={question ? { question, time } : null} panel={{ listing, onListed: () => setListing(false), time }} />}
        </Load>
      </div>
    </div>
  );
}
