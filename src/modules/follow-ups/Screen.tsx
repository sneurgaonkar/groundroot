import type { ScreenProps } from "../../core/module.ts";
import { Activity } from "./activity.tsx";
import { AtRisk } from "./at-risk.tsx";
import { NewLeads } from "./leads.tsx";
import { FollowupList } from "./list.tsx";
import type { Body } from "./output.ts";
import { Reopen } from "./reopen.tsx";
import { Setup } from "./setup.tsx";

export default function Screen({ page, body }: ScreenProps<Body>) {
  if (page === "reopen") return <Reopen came={body.reopen} />;
  if (page === "activity") return <Activity own={body.own} team={body.team} />;
  if (page === "at-risk") return <AtRisk came={body.atRisk} />;
  if (page === "leads") return <NewLeads came={body.leads} />;
  return page === "setup" ? <Setup came={body.setup} /> : <FollowupList came={body.list} />;
}
