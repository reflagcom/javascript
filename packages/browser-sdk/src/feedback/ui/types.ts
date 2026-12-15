import { Position } from "../../ui/types";

export type WithRequired<T, K extends keyof T> = T & { [P in K]-?: T[P] };

export interface FeedbackSubmission {
  question: string;
  feedbackId?: string;
  score: number;
  comment: string;
}

export interface FeedbackScoreSubmission {
  feedbackId?: string;
  question: string;
  score: number;
}

export interface OnScoreSubmitResult {
  feedbackId: string;
}

export interface OpenFeedbackFormOptions {
  key: string;
  title?: string;

  /**
   * Control the placement and behavior of the feedback form.
   */
  position?: Position;

  /**
   * Add your own custom translations for the feedback form.
   * Undefined translation keys fall back to english defaults.
   */
  translations?: Partial<FeedbackTranslations>;

  /**
   * Open the form with both the score and comment fields visible.
   * Defaults to `false`
   */
  openWithCommentVisible?: boolean;

  onSubmit: (data: FeedbackSubmission) => Promise<void> | void;

  /**
   * Handle a copy of submitted feedback, for example to send it to analytics
   * or your own CRM. Called once per form after a successful Send, or when
   * the form closes with a saved score but no successful Send. Replacing the
   * form with another feedback form also counts as closing it.
   *
   * On close, waits for pending saves and reports the latest saved score
   * with an empty comment. Drafts and failed comments are never included.
   * Closing without saved feedback does not trigger the callback. Navigating
   * away or closing the tab can prevent the callback from running.
   */
  onAfterSubmit?: (data: FeedbackSubmission) => void;

  onScoreSubmit?: (
    data: FeedbackScoreSubmission,
  ) => Promise<OnScoreSubmitResult>;
  onClose?: () => void;
  onDismiss?: () => void;
}
/**
 * You can use this to override text values in the feedback form
 * with desired language translation
 */
export type FeedbackTranslations = {
  /**
   *
   */
  DefaultQuestionLabel: string;
  QuestionPlaceholder: string;
  ScoreStatusDescription: string;
  ScoreStatusLoading: string;
  ScoreStatusReceived: string;
  ScoreVeryDissatisfiedLabel: string;
  ScoreDissatisfiedLabel: string;
  ScoreNeutralLabel: string;
  ScoreSatisfiedLabel: string;
  ScoreVerySatisfiedLabel: string;
  SuccessMessage: string;
  SendButton: string;
};
