// What each route in src/core/api/assistant.ts leaves in the activity log: the actions, or why there are none.
export const assistantLogged: Record<string, string[] | string> = {
  switchAssistant: ["assistant.switch"], makeKey: ["key.create"], endKey: ["key.end"],
  answerProgram: ["assistant.allow"], endConnected: ["assistant.end"], giveAccess: ["assistant.reused"], giveBack: ["assistant.end"],
  lookAtProgram: "only reads who asks. Nothing is given until someone presses Allow",
  mcp: "only reads. Each key shows when it was last used",
};
