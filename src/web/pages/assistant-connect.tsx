// What a person sees who opens the address for assistants in their browser.
// Anyone can open it, so it says how to connect and nothing about the company.
import { Link } from "react-router";
import { CopyField } from "../copy-field.tsx";
import { address } from "../door.ts";
import { PageHead } from "../parts.tsx";

export default function AssistantConnect() {
  return (
    <>
      <PageHead title="This address is for AI assistants" lead="There is nothing to see here in a browser. An assistant such as Claude or ChatGPT uses it to read a Groundroot for you." />
      <div className="stack">
        <CopyField label="Address" value={address()} main />
        <ol className="steps">
          <li>Copy the address.</li>
          <li>In your assistant, add a custom connector, or a custom MCP server, with this address.</li>
          <li>Your assistant opens a page here. Sign in, check who is asking, and press <strong>Allow</strong>.</li>
        </ol>
        <p>It works only for people with an account here, and only after an owner has turned AI assistants on. It can read what you can read, and can't change anything.</p>
        <p><Link to="/assistant">Sign in to see the steps for each assistant</Link></p>
      </div>
    </>
  );
}
