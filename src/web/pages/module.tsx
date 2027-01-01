// The one page every module shares. It handles the four states, so that a
// module's own Screen.tsx only draws data that passed its checks.
import { Suspense, useEffect, useState, type ComponentType } from "react";
import { Link, useLocation, useParams } from "react-router";
import type { ScreenProps } from "../../core/module.ts";
import { kindsInWords } from "../../core/page-list.ts";
import { when } from "../format.ts";
import { later } from "../later.tsx";
import { Empty, LateNote, Load, PageHead, Skeleton } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useLoad } from "../use.ts";

const found = import.meta.glob<{ default: ComponentType<ScreenProps<unknown>> }>(["../../modules/*/Screen.tsx", "!../../modules/_*/Screen.tsx"]);
const screens = new Map(Object.entries(found).map(([file, load]) => [file.split("/").at(-2)!, later(load)]));

/** The first module in the menu is the first page. */
export default function ModulePage() {
  const { modules, person, isOwner } = useSignedIn();
  const { name: asked, page } = useParams();
  const name = asked ?? modules.find((module) => module.enabled && module.roles.includes(person.role))?.name;
  if (!name) {
    return (
      <>
        <PageHead title="Nothing is switched on" />
        <Empty title="Every page is off" action={isOwner && <Link className="button main" to="/settings#modules">Choose what to turn on</Link>}>
          {isOwner ? "Turn on at least one part of Groundroot to see it here." : "Ask an owner to turn on the parts you need."}
        </Empty>
      </>
    );
  }
  return <Module key={`${name}/${page ?? ""}`} name={name} sub={page} />;
}

function Module({ name, sub }: { name: string; sub: string | undefined }) {
  const { modules, workspace, isOwner, sampleLoaded } = useSignedIn();
  // As it was when the page opened. What someone picks after that, the page asks for itself.
  const { search } = useLocation();
  const [query] = useState(() => Object.fromEntries(new URLSearchParams(search)));
  const page = useLoad(sub === undefined ? "module" : "subPage", { params: { name, ...(sub !== undefined && { page: sub }) }, query });
  const module = page.data?.module ?? modules.find((module) => module.name === name);
  const about = sub === undefined ? module : page.data?.page ?? module?.pages.find((one) => one.name === sub);
  const screen = screens.get(name);
  // Fetched next to the data, not after it.
  useEffect(() => screen?.start(), [screen]);
  const asOf = page.data?.asOf;
  return (
    <>
      <PageHead title={about?.title ?? "Page"} lead={about?.description}>
        {asOf && <p className="as-of">As of {when(asOf, workspace.timeZone)}</p>}
      </PageHead>
      <Load from={page} name={about?.title ?? "this page"}>
        {(data) => {
          if (data.state === "needs_data") {
            return (
              <Empty
                title={`This page needs ${kindsInWords((data.page ?? data.module).needs)}`}
                action={isOwner && !sampleLoaded && <Link className="button main" to="/settings#sample">Look at it with sample data</Link>}
              >
                {sampleLoaded || !isOwner ? "It fills in by itself once a connected tool shares them." : "It fills in by itself once a connected tool shares them. Until then, you can see how it looks with a made-up company."}
              </Empty>
            );
          }
          return (
            <>
              {data.state === "late" && (
                <LateNote title="Late: some of this is older than it should be.">
                  {asOf ? `The oldest part is from ${when(asOf, workspace.timeZone)}.` : "At least one tool hasn't finished sending its data."}{" "}
                  {isOwner ? <Link to="/health">See which tool in Health</Link> : "An owner can see which tool in Health."}
                </LateNote>
              )}
              {screen && <Suspense fallback={<Skeleton name={(data.page ?? data.module).title} />}><screen.Page page={data.page?.name} body={data.body} asOf={data.asOf} sample={data.sample} /></Suspense>}
            </>
          );
        }}
      </Load>
    </>
  );
}
