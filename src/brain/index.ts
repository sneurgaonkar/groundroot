// What the rest of the app may use: the approved facts, a way to propose a
// draft and a way to ask a person. Approving isn't here on purpose.
export { proposeFact, proposeOnce, readFacts, type Fact, type ReadFact, type FactSource, type FactType } from "./facts.ts";
export { openDecision, type DecisionOption } from "./decisions.ts";
