export const FEEDBACK_SUBMIT_ERROR =
  "Couldn't submit feedback. Please try again.";

/** A successful response without the JSON result required by standalone reply(). */
export class EmptyFeedbackReplyError extends SyntaxError {}
