import { personOf } from "../brain/person.ts";
import { isAnswerKind } from "../connectors/index.ts";
import { API } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { route, type Route } from "../core/http.ts";
import { addQuestions, decideClaim, removeQuestion, switchAsking, switchQuestion } from "./edit.ts";

export const answersRoutes: Route[] = [
  route({ ...API.addQuestions, handler: (ctx) => addQuestions(ctx.db, personOf(ctx), ctx.body.questions) }),
  route({ ...API.switchQuestion, handler: async (ctx) => { await switchQuestion(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.on); } }),
  route({ ...API.removeQuestion, handler: async (ctx) => { await removeQuestion(ctx.db, personOf(ctx), ctx.params.id!); } }),
  route({
    ...API.switchAsking,
    handler: async (ctx) => {
      const { kind } = ctx.params;
      if (!kind || !isAnswerKind(kind)) throw new AppError("not_found");
      await switchAsking(ctx.db, personOf(ctx), kind, ctx.body.on);
    },
  }),
  route({ ...API.decideClaim, handler: async (ctx) => { await decideClaim(ctx.db, personOf(ctx), ctx.params.id!, ctx.body.claim, ctx.body.to); } }),
];
