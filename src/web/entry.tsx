// The frame around the pages you see before you are inside: sign in, setup,
// private links.
import type { ReactNode } from "react";
import { Mark } from "./parts.tsx";

export function Entry({ children }: { children: ReactNode }) {
  return (
    <div className="entry">
      <header className="entry-side">
        <p className="brand"><Mark />Groundroot</p>
        <Roots />
        <p className="entry-line">Your team's numbers, knowledge and customer conversations, growing from one place.</p>
      </header>
      <main id="main" tabIndex={-1} className="entry-main">{children}</main>
    </div>
  );
}

/** A stem and its roots, drawn as one line each. Decoration only. */
function Roots() {
  return (
    <svg className="roots" viewBox="0 0 320 360" aria-hidden="true">
      <path className="ground" d="M0 120H320" />
      <path d="M160 24V336" />
      <path d="M160 24c0-10 8-18 20-18M160 52c0-12-10-22-24-22M160 80c0-14 14-24 30-24" />
      <path d="M160 120c0 60-38 84-84 104s-60 56-60 104M160 120c0 60 38 84 84 104s60 56 60 104" />
      <path d="M160 150c0 64-22 92-50 116s-38 44-38 70M160 150c0 64 22 92 50 116s38 44 38 70" />
      <path d="M160 196c0 52-10 78-20 98s-14 28-14 42M160 196c0 52 10 78 20 98s14 28 14 42" />
      <path d="M108 208c-18 3-46-2-66-22M212 208c18 3 46-2 66-22M118 258c-14 4-28 4-44-2M202 258c14 4 28 4 44-2" />
    </svg>
  );
}
