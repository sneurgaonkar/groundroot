// Starts a page when someone points at its link, moves to it by keyboard or
// presses it. By the time they let go, much of it is often there.
import { questionsOf, startQuestions } from "./questions.ts";

/** Long enough that a pointer on its way to something else starts nothing. */
const REST_MS = 65;
const savesData = (): boolean => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

/** The page of this app behind a link, unless it is the one that is open: what else can be picked on a page, the page loads by itself. */
function pageBehind(target: EventTarget | null): URL | null {
  const link = target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!link || link.target || link.hasAttribute("download")) return null;
  const url = new URL(link.href);
  return url.origin === location.origin && url.pathname !== location.pathname ? url : null;
}

/** `code` fetches the page's own code. Returns how to stop. */
export function startEarly(first: string | undefined, code: (path: string) => void): () => void {
  let resting: ReturnType<typeof setTimeout> | undefined;
  const begin = (target: EventTarget | null) => {
    clearTimeout(resting);
    const url = pageBehind(target);
    if (!url || savesData()) return;
    code(url.pathname);
    startQuestions(questionsOf(url, first));
  };
  const rest = ({ target }: Event) => {
    clearTimeout(resting);
    if (pageBehind(target)) resting = setTimeout(() => begin(target), REST_MS);
  };
  const press = ({ target }: Event) => begin(target);
  const on = [["pointerover", rest], ["focusin", rest], ["pointerdown", press]] as const;
  for (const [name, listener] of on) document.addEventListener(name, listener, { passive: true });
  return () => {
    clearTimeout(resting);
    for (const [name, listener] of on) document.removeEventListener(name, listener);
  };
}
