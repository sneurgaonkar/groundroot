import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { type Block, type Inline, type LinkRule, parseMarkdown } from "./markdown.ts";

const line = (parts: Inline[]): ReactNode => parts.map((part, i) => (
  <Fragment key={i}>
    {typeof part === "string" ? part
      : part.kind === "code" ? <code>{part.text}</code>
      : part.kind === "link" && part.href.startsWith("/") ? <Link to={part.href}>{line(part.parts)}</Link>
      : part.kind === "link" ? <a href={part.href} target="_blank" rel="noopener noreferrer">{line(part.parts)}</a>
      : part.kind === "strong" ? <strong>{line(part.parts)}</strong> : <em>{line(part.parts)}</em>}
  </Fragment>
));

function blocks(list: Block[], first = 3): ReactNode {
  // The document sits under a title of its own, so its headings start one level
  // below that and never skip one, whatever the writer used.
  const top = Math.min(...list.map((block) => (block.kind === "heading" ? block.level : 6)));
  let last = first - 1;
  return list.map((block, i) => {
    switch (block.kind) {
      case "heading": {
        last = Math.min(block.level - top + first, last + 1, 6);
        const Heading = `h${last}` as "h2" | "h3" | "h4" | "h5" | "h6";
        return <Heading key={i}>{line(block.parts)}</Heading>;
      }
      case "paragraph": return <p key={i}>{line(block.parts)}</p>;
      case "code": return <pre key={i} tabIndex={0} className="scroll"><code>{block.text}</code></pre>;
      case "quote": return <blockquote key={i}>{blocks(block.blocks)}</blockquote>;
      case "table": return (
        <div key={i} className="scroll" tabIndex={0} role="group" aria-label="Table">
          <table className="table">
            <thead><tr>{block.head.map((cell, n) => (cell.length > 0 ? <th key={n} scope="col">{line(cell)}</th> : <td key={n} />))}</tr></thead>
            <tbody>{block.rows.map((row, n) => <tr key={n}>{row.map((cell, k) => (k === 0 ? <th key={k} scope="row">{line(cell)}</th> : <td key={k}>{line(cell)}</td>))}</tr>)}</tbody>
          </table>
        </div>
      );
      case "rule": return <hr key={i} />;
      case "list": {
        const items = block.items.map((item, n) => <li key={n}>{line(item)}</li>);
        return block.ordered ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>;
      }
    }
  });
}

/** Someone's Markdown as React elements. No text in it can become HTML. `first` is the level of its largest heading. */
export const Text = ({ children, first, link }: { children: string; first?: 2 | 3; link?: LinkRule }) => <div className="paper">{blocks(parseMarkdown(children, 0, link), first)}</div>;
