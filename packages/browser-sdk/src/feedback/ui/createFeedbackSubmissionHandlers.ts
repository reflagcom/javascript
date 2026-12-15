import { FEEDBACK_SUBMIT_ERROR } from "../constants";
import {
  FeedbackScoreSubmission,
  FeedbackSubmission,
  OpenFeedbackFormOptions,
} from "./types";

/** A form owns its saves until they settle, even if another form replaces it. */
export function createFeedbackSubmissionHandlers(
  options: OpenFeedbackFormOptions,
  setScoreState: (state: "idle" | "submitting" | "submitted") => void,
) {
  let closed = false;
  let notified = false;
  let pendingScores = 0;
  let pendingSends = 0;
  let latestRequest = 0;
  let latestSaved = 0;
  let latestId = 0;
  let feedbackId: string | undefined;
  let savedScore: FeedbackScoreSubmission | undefined;

  const notify = async (data: FeedbackSubmission) => {
    if (notified || !options.onAfterSubmit) return;
    notified = true;
    try {
      await options.onAfterSubmit(data);
    } catch (error) {
      // A consumer callback must not interrupt dismissal or make a saved response look unsent.
      console.error("[Reflag] onAfterSubmit callback failed", error);
    }
  };

  const notifyOnClose = () => {
    if (closed && !pendingScores && !pendingSends && savedScore) {
      void notify({ ...savedScore, feedbackId, comment: "" });
    }
  };

  return {
    async onScoreSubmit(data: FeedbackScoreSubmission) {
      if (!options.onScoreSubmit) return;
      const request = ++latestRequest;
      pendingScores++;
      setScoreState("submitting");
      try {
        const sentId = feedbackId;
        const result = await options.onScoreSubmit({
          ...data,
          feedbackId: sentId,
        });
        // A custom handler delegating to handlers.reply can resolve without
        // an acknowledgement on HTTP failure. Only record successful saves.
        if (!result) throw new Error(FEEDBACK_SUBMIT_ERROR);
        const savedId = result.feedbackId || sentId;
        // Responses can arrive out of order. An update may acknowledge the
        // latest rating without returning the ID from an earlier save.
        if (request > latestSaved) {
          latestSaved = request;
          savedScore = data;
        }
        if (savedId && request > latestId) {
          latestId = request;
          feedbackId = savedId;
        }
      } catch (error) {
        if (request === latestRequest) throw error;
      } finally {
        pendingScores--;
        // Keep Send disabled while an earlier save can still supply its ID.
        if (!closed && (!pendingScores || latestId === latestRequest)) {
          setScoreState(latestSaved === latestRequest ? "submitted" : "idle");
        }
        notifyOnClose();
      }
    },
    async onSubmit(data: FeedbackSubmission) {
      pendingSends++;
      try {
        const submission = { ...data, feedbackId };
        await options.onSubmit(submission);
        void notify(submission);
      } finally {
        pendingSends--;
        notifyOnClose();
      }
    },
    onClose() {
      if (closed) return;
      closed = true;
      notifyOnClose();
      options.onClose?.();
    },
  };
}
