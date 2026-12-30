// What each route in src/core/api/ask.ts leaves in the activity log: the actions, or why there are none.
export const askLogged: Record<string, string[] | string> = {
  ask: "it only adds to the person's own chat. The AI's work is counted in ai_runs",
  askReady: "it only adds to the person's own chat",
  renameChat: "nobody but that person ever sees the name",
  deleteChat: ["chat.delete"], keepChats: ["chat.keep"],
  saveAnswer: ["answer.save"], deleteAnswer: ["answer.delete"],
};
