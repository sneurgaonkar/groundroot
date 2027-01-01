import type { ScreenProps } from "../../core/module.ts";
import { Activity } from "./activity.tsx";
import { FollowupList } from "./list.tsx";
import type { Body } from "./output.ts";
import { Setup } from "./setup.tsx";

export default function Screen({ page }: ScreenProps<Body>) {
  if (page === "activity") return <Activity />;
  return page === "setup" ? <Setup /> : <FollowupList />;
}
