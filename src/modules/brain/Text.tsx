import { Fragment, type ReactNode } from "react";
import { type Block, type Inline, parseMarkdown } from "./markdown.ts";

const line = (parts: Inline[]): ReactNode => parts.map((part, i) => (
  <Fragment key={i}>
    {typeof part === "string" ? part
      : part.kind === "code" ? <code>{part.text}</code>
      : part.kind === "link" ? <a href={part.href} target="_blank" rel="noopener noreferrer">{line(part.parts)}</a>
      : part.kind === "strong" ? <strong>{line(part.parts)}</strong> : <em>{line(part.parts)}</em>}
  </Fragment>
));

function blocks(list: Block[]): ReactNode {
  // The document sits under a title of its own, so its headings start one level
  // below that and never skip one, whatever the writer used.
  const top = Math.min(...list.map((block) => (block.kind === "heading" ? block.level : 6)));
  let last = 2;
  return list.map((block, i) => {
    switch (block.kind) {
      case "heading": {
        last = Math.min(block.level - top + 3, last + 1, 6);
        const Heading = `h${last}` as "h3" | "h4" | "h5" | "h6";
        return <Heading key={i}>{line(block.parts)}</Heading>;
      }
      case "paragraph": return <p key={i}>{line(block.parts)}</p>;
      case "code": return <pre key={i} tabIndex={0} className="scroll"><code>{block.text}</code></pre>;
      case "quote": return <blockquote key={i}>{blocks(block.blocks)}</blockquote>;
      case "rule": return <hr key={i} />;
      case "list": {
        const items = block.items.map((item, n) => <li key={n}>{line(item)}</li>);
        return block.ordered ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>;
      }
    }
  });
}

/** Someone's Markdown as React elements. No text in it can become HTML. */
export const Text = ({ children }: { children: string }) => <div className="paper">{blocks(parseMarkdown(children))}</div>;
