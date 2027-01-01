// Help: the pages in docs/guide, so what stands here and on GitHub is one text.
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ApiFailure } from "../api.ts";
import { guideLink } from "../guide.ts";
import { Icon } from "../icons.tsx";
import { Button, ErrorNote, LateNote, PageHead, Skeleton } from "../parts.tsx";
import { Text } from "../text.tsx";

const files = import.meta.glob<string>("../../../docs/guide/*.md", { query: "?raw", import: "default" });
const LATE_MS = 8000;

export default function Help() {
  const { name } = useParams();
  // Another page starts from nothing, as if it was opened for the first time.
  return <Guide key={name ?? ""} name={name ?? "README"} />;
}

function Guide({ name }: { name: string }) {
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState<"missing" | "failed" | "late" | null>(null);
  useEffect(() => {
    const load = files[`../../../docs/guide/${name}.md`];
    if (!load) { setProblem("missing"); return; }
    let gone = false;
    const late = setTimeout(() => setProblem("late"), LATE_MS);
    load().then((found) => { if (!gone) { setText(found); setProblem(null); } }, () => { if (!gone) setProblem("failed"); }).finally(() => clearTimeout(late));
    return () => { gone = true; clearTimeout(late); };
  }, [name]);
  const back = name !== "README" && <p><Link className="back" to="/help"><Icon name="back" size={16} />All help pages</Link></p>;
  if (problem === "missing") return <>{back}<PageHead title="Help" /><ErrorNote failure={new ApiFailure("not_found", "There is no help page at this address.", "Pick one from all help pages.")} /></>;
  // A browser remembers that a file failed, so only loading the page again helps.
  if (problem === "failed") return <>{back}<PageHead title="Help" /><ErrorNote failure={new ApiFailure("page_broken", "This help page couldn't be loaded.", "Try again. Groundroot may have just been updated.")} retry={() => location.reload()} /></>;
  if (text === null) return <>{problem === "late" && <LateNote title="This takes longer than usual.">Your connection may be slow. <Button onClick={() => location.reload()}>Try again</Button></LateNote>}<Skeleton name="Help" /></>;
  const end = text.indexOf("\n");
  return (
    <>
      {back}
      <PageHead title={text.slice(2, end).trim()} />
      <article className="help"><Text first={2} link={guideLink}>{text.slice(end)}</Text></article>
    </>
  );
}
