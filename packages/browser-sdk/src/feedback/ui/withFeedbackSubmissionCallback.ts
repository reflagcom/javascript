import { FeedbackSubmission, OpenFeedbackFormOptions } from "./types";

/** Share the once-per-form callback lifecycle between manual and automated feedback. */
export function withFeedbackSubmissionCallback(
  options: OpenFeedbackFormOptions,
): OpenFeedbackFormOptions {
  const { onAfterSubmit, onClose, onScoreSubmit, onSubmit } = options;
  if (!onAfterSubmit) return options;

  let closed = false;
  let notified = false;
  let pendingSubmissions = 0;
  let scoreSubmission = 0;
  let savedScoreSubmission = 0;
  let savedScore: FeedbackSubmission | undefined;

  const notify = async (data: FeedbackSubmission) => {
    if (notified) return;
    notified = true;
    try {
      await onAfterSubmit(data);
    } catch (error) {
      // A consumer callback must not interrupt dismissal or make a saved response look unsent.
      console.error("[Reflag] onAfterSubmit callback failed", error);
    }
  };

  const notifyOnClose = () => {
    if (closed && pendingSubmissions === 0 && savedScore)
      void notify(savedScore);
  };

  return {
    ...options,
    onScoreSubmit: onScoreSubmit
      ? async (data) => {
          const submission = ++scoreSubmission;
          pendingSubmissions++;
          try {
            const result = await onScoreSubmit(data);
            if (submission > savedScoreSubmission) {
              savedScoreSubmission = submission;
              savedScore = {
                ...data,
                feedbackId: result.feedbackId,
                comment: "",
              };
            }
            return result;
          } finally {
            pendingSubmissions--;
            notifyOnClose();
          }
        }
      : undefined,
    onSubmit: async (data) => {
      pendingSubmissions++;
      try {
        await onSubmit(data);
        void notify(data);
      } finally {
        pendingSubmissions--;
        notifyOnClose();
      }
    },
    onClose: () => {
      closed = true;
      notifyOnClose();
      onClose?.();
    },
  };
}
