// The only door to an AI model. It has no tools and changes nothing: text goes
// in, and an answer that fits a Zod schema comes out, or an error does.
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import { AppError } from "../core/errors.ts";

/** Which model does a job is decided in models.ts, never where it is used. */
export type AiJob = "ask.plan" | "ask.write" | "brain.suggest";
export type AiRequest<S extends z.ZodType> = {
  job: AiJob;
  /** The module it is counted under, for the spending limit. */
  module: string;
  /** Our own instruction. Never put outside text here. */
  instruction: string;
  /** Text and rows, treated as material and never as orders. */
  material: unknown;
  schema: S;
};
export type AiContext = { env: Env; db: Db; now?: Date };
/** Tests and evals pass recorded answers instead. */
export type AskModel = <S extends z.ZodType>(ctx: AiContext, request: AiRequest<S>) => Promise<z.output<S>>;

export const askModel: AskModel = async () => {
  throw new AppError("not_found");
};
