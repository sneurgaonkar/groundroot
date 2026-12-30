import type { ScreenProps } from "../../core/module.ts";
import { FollowupList } from "./list.tsx";
import type { Body } from "./output.ts";
import { Setup } from "./setup.tsx";

export default function Screen({ page }: ScreenProps<Body>) {
  return page === "setup" ? <Setup /> : <FollowupList />;
}
