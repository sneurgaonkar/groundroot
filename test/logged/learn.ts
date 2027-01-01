// What each route in src/core/api/learn.ts leaves in the activity log.
export const learnLogged: Record<string, string[] | string> = {
  uploadToLearn: ["brain.learn_file"], startLearning: ["brain.learn"],
  // One row for each fact, as when they are approved one by one.
  approveFacts: ["fact.approve"],
};
