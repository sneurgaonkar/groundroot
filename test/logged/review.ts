// What each route in src/core/api/review.ts leaves in the activity log: the actions, or why there are none.
export const reviewLogged: Record<string, string[] | string> = {
  makeReview: ["review.make"], editReview: ["review.edit"], removeFinding: ["review.remove_finding"], judgeReason: ["review.judge"],
  approveReview: ["review.approve"], correctReview: ["review.correct"], sendReview: ["review.send"], reviewToSlack: ["review.slack_switch"],
  shareReview: ["review.share"], endReviewLink: ["review.unshare"],
  sharedReview: "only reads, and has a token in its body",
};
