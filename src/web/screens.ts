// The screens of all modules. Each is fetched when it is needed.
import type { ComponentType } from "react";
import type { ScreenProps } from "../core/module.ts";
import { later } from "./later.tsx";

const found = import.meta.glob<{ default: ComponentType<ScreenProps<unknown>> }>(["../modules/*/Screen.tsx", "!../modules/_*/Screen.tsx"]);
export const screens = new Map(Object.entries(found).map(([file, load]) => [file.split("/").at(-2)!, later(load)]));
