import { AppError } from "../core/errors.ts";
import type { Action, Connector, Reads } from "./types.ts";

/** The `read` function of a connector, from the actions it knows. Anything else is refused. */
export function reader(actions: { [A in Action]?: (params: Reads[A]["params"]) => Promise<Reads[A]["gives"]> }): Connector["read"] {
  return async (action, params) => {
    const run = Object.hasOwn(actions, action) ? actions[action] : undefined;
    if (!run) throw new AppError("tool_action_refused");
    return run(params);
  };
}
