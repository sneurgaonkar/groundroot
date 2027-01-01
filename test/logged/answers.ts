// What each route in src/core/api/answers.ts leaves in the activity log.
export const answersLogged: Record<string, string[] | string> = {
  addQuestions: ["answers.question_add"], switchQuestion: ["answers.question_switch"], removeQuestion: ["answers.question_remove"], switchAsking: ["answers.asking"], decideClaim: ["answers.claim"],
};
