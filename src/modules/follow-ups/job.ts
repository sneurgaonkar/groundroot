import { defineJob } from "../../core/module.ts";
import type { Body } from "./output.ts";

export const job = defineJob<Body>({ schedule: null, read: async () => ({}) });
