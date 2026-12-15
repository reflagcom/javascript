import type { BulkEvent } from "../bulkQueue";
import { HttpClient } from "../httpClient";
import { Logger } from "../logger";
import { AblySSEChannel, openAblySSEChannel } from "../sse";
import { Position } from "../ui/types";
import { logResponseError } from "../utils/responseError";
import { retryOnThrow } from "../utils/retry";
import { FEEDBACK_SUBMIT_ERROR } from "./constants";
import {
  FeedbackPromptCompletionHandler,
  parsePromptMessage,
  processPromptMessage,
} from "./prompts";
import * as feedbackLib from "./ui";
import { DEFAULT_POSITION } from "./ui";
import { FeedbackTranslations, OpenFeedbackFormOptions } from "./ui/types";

const INITIAL_FETCH_RETRY_DELAYS_MS = [0, 5000];

export type Key = string;

export type FeedbackOptions = {
  /**
   * Enables automatic feedback prompting if it's set up in Reflag
   */
  enableAutoFeedback?: boolean;

  /**
   *
   */
  autoFeedbackHandler?: FeedbackPromptHandler;

  /**
   * With these options you can override the look of the feedback prompt
   */
  ui?: {
    /**
     * Control the placement and behavior of the feedback form.
     */
    position?: Position;

    /**
     * Add your own custom translations for the feedback form.
     * Undefined translation keys fall back to english defaults.
     */
    translations?: Partial<FeedbackTranslations>;
  };
};

export type RequestFeedbackData = Omit<
  OpenFeedbackFormOptions,
  "key" | "onSubmit"
> & {
  /**
   * Company ID from your own application.
   */
  companyId?: string;

  /**
   * Flag key.
   */
  flagKey: string;
};

export type RequestFeedbackOptions = RequestFeedbackData & {
  /**
   * User ID from your own application.
   */
  userId: string;
};

export type UnassignedFeedback = {
  /**
   * Flag key.
   */
  flagKey: string;

  /**
   * Reflag feedback ID
   */
  feedbackId?: string;

  /**
   * The question that was presented to the user.
   */
  question?: string;

  /**
   * The original question.
   * This only needs to be populated if the feedback was submitted through the automated feedback surveys channel.
   */
  promptedQuestion?: string;

  /**
   * Customer satisfaction score.
   */
  score?: number;

  /**
   * User supplied comment about your flag.
   */
  comment?: string;

  /**
   * Reflag feedback prompt ID.
   *
   * This only exists if the feedback was submitted
   * as part of an automated prompt from Reflag.
   *
   * Used for internal state management of automated
   * feedback.
   */
  promptId?: string;

  /**
   * Source of the feedback, depending on how the user was asked
   * - `prompt` - Feedback submitted by way of an automated feedback survey (prompted)
   * - `widget` - Feedback submitted via `requestFeedback`
   * - `sdk` - Feedback submitted via `feedback`
   */
  source?: "prompt" | "sdk" | "widget";
};

export type Feedback = UnassignedFeedback & {
  /**
   * User ID from your own application.
   */
  userId?: string;

  /**
   * Company ID from your own application.
   */
  companyId?: string;
};

export type FeedbackPrompt = {
  /**
   * Specific question user was asked
   */
  question: string;

  /**
   * Feedback prompt should appear only after this time
   */
  showAfter: Date;

  /**
   * Feedback prompt will not be shown after this time
   */
  showBefore: Date;

  /**
   * Id of the prompt
   */
  promptId: string;

  /**
   * Feature ID from Reflag
   */
  featureId: string;
};

export type FeedbackPromptReply = {
  /** ID of the saved feedback to update when changing a rating or adding a comment. */
  feedbackId?: string;
  question: string;
  companyId?: string;
  score?: number;
  comment?: string;
};

export type FeedbackPromptReplyHandler = <T extends FeedbackPromptReply | null>(
  reply: T,
) => T extends null ? Promise<void> : Promise<{ feedbackId: string }>;

export type FeedbackPromptHandlerOpenFeedbackFormOptions = Omit<
  RequestFeedbackOptions,
  "featureId" | "flagKey" | "userId" | "companyId" | "onClose" | "onDismiss"
>;

export type FeedbackPromptHandlerCallbacks = {
  reply: FeedbackPromptReplyHandler;
  openFeedbackForm: (
    options: FeedbackPromptHandlerOpenFeedbackFormOptions,
  ) => void;
};

export type FeedbackPromptHandler = (
  prompt: FeedbackPrompt,
  handlers: FeedbackPromptHandlerCallbacks,
) => void;

export const createDefaultFeedbackPromptHandler = (
  options: FeedbackPromptHandlerOpenFeedbackFormOptions = {},
): FeedbackPromptHandler => {
  return (_prompt: FeedbackPrompt, handlers) => {
    handlers.openFeedbackForm(options);
  };
};
export const DEFAULT_FEEDBACK_CONFIG = {
  promptHandler: createDefaultFeedbackPromptHandler(),
  feedbackPosition: DEFAULT_POSITION,
  translations: {},
  autoFeedbackEnabled: true,
};

// Payload can include featureId or flagKey, but the public API only exposes flagKey
// We use featureId internally because prompting is based on featureId
type FeedbackPayload = Omit<Feedback, "flagKey"> & {
  featureId?: string;
  flagKey?: string;
};

export async function feedback(
  httpClient: HttpClient,
  logger: Logger,
  payload: FeedbackPayload,
) {
  if (!payload.score && !payload.comment) {
    logger.error(
      "`feedback` call ignored, either `score` or `comment` must be provided",
    );
    return;
  }

  if (!payload.userId) {
    logger.error("`feedback` call ignored, no `userId` provided");
    return;
  }

  const featureId = "featureId" in payload ? payload.featureId : undefined;
  const flagKey = "flagKey" in payload ? payload.flagKey : undefined;

  if (!featureId && !flagKey) {
    logger.error(
      "`feedback` call ignored. Neither `featureId` nor `flagKey` have been provided",
    );
    return;
  }

  // set default source to sdk
  const feedbackPayload = {
    ...payload,
    flagKey: undefined,
    source: payload.source ?? "sdk",
    featureId,
    key: flagKey,
  };

  const res = await httpClient.post({
    path: `/feedback`,
    body: feedbackPayload,
    keepalive: true,
  });

  if (!res.ok) {
    await logResponseError({
      logger,
      res,
      message: "feedback request failed",
    });
  }

  logger.debug(`sent feedback`, res);
  return res;
}

/** An update can acknowledge the score without returning a new ID. */
export async function readScoreResponse(response: Response | undefined) {
  if (!response?.ok) throw new Error(FEEDBACK_SUBMIT_ERROR);
  const body = (await response.text()).trim();
  return body ? JSON.parse(body) : {};
}

export class AutoFeedback {
  private initialized = false;
  private sseChannel: AblySSEChannel | null = null;

  constructor(
    private sseBaseUrl: string,
    private logger: Logger,
    private httpClient: HttpClient,
    private feedbackPromptHandler: FeedbackPromptHandler = createDefaultFeedbackPromptHandler(),
    private userId: string,
    private position: Position = DEFAULT_POSITION,
    private feedbackTranslations: Partial<FeedbackTranslations> = {},
    private enqueueBulkEvent?: (event: BulkEvent) => Promise<void>,
    private credentials?: RequestCredentials,
  ) {}

  /**
   * Start receiving automated feedback surveys.
   */
  async initialize() {
    if (this.initialized) {
      this.logger.warn("automatic feedback client already initialized");
      return;
    }
    this.initialized = true;

    const channel = await this.getChannel();
    if (!channel) return;

    try {
      this.logger.debug(`automatic feedback enabled`, channel);
      this.sseChannel = openAblySSEChannel({
        channel,
        callback: (message) =>
          this.handleFeedbackPromptRequest(
            this.userId,
            message.data ?? message,
          ),
        logger: this.logger,
        sseBaseUrl: this.sseBaseUrl,
        credentials: this.credentials,
      });
      this.logger.debug(`automatic feedback connection established`);
    } catch (e) {
      this.logger.error(`error initializing automatic feedback client`, e);
    }
  }

  stop() {
    if (this.sseChannel) {
      this.sseChannel.close();
      this.sseChannel = null;
    }
  }

  async setUser(userId: string) {
    this.stop();
    this.initialized = false;
    this.userId = userId;
    await this.initialize();
  }

  setUserId(userId: string) {
    this.userId = userId;
  }

  handleFeedbackPromptRequest(userId: string, message: any) {
    const parsed = parsePromptMessage(message);
    if (!parsed) {
      this.logger.error(`invalid feedback prompt message received`, message);
    } else {
      if (
        !processPromptMessage(userId, parsed, async (u, m, cb) => {
          await this.feedbackPromptEvent({
            promptId: parsed.promptId,
            featureId: parsed.featureId,
            promptedQuestion: parsed.question,
            event: "received",
            userId,
          });
          await this.triggerFeedbackPrompt(u, m, cb);
        })
      ) {
        this.logger.info(
          `feedback prompt not shown, it was either expired or already processed`,
          message,
        );
      }
    }
  }

  async triggerFeedbackPrompt(
    userId: string,
    message: FeedbackPrompt,
    completionHandler: FeedbackPromptCompletionHandler,
  ) {
    const promptFields = {
      promptId: message.promptId,
      featureId: message.featureId,
      promptedQuestion: message.question,
      userId,
    };
    await this.feedbackPromptEvent({ ...promptFields, event: "shown" });

    const submitReply = async (reply: FeedbackPromptReply) => {
      const feedbackPayload = {
        ...promptFields,
        feedbackId: reply.feedbackId,
        companyId: reply.companyId,
        score: reply.score,
        comment: reply.comment,
        question: reply.question,
        source: "prompt",
      } satisfies FeedbackPayload;

      const response = await feedback(
        this.httpClient,
        this.logger,
        feedbackPayload,
      );

      completionHandler();
      return response;
    };

    const replyCallback: FeedbackPromptReplyHandler = async (reply) => {
      if (!reply) {
        await this.feedbackPromptEvent({ ...promptFields, event: "dismissed" });

        completionHandler();
        return;
      }

      const response = await submitReply(reply);
      if (!response?.ok) return;
      if (!reply.feedbackId) return response.json();
      // An update can acknowledge the existing ID with an empty body.
      const result = await readScoreResponse(response);
      return { ...result, feedbackId: result?.feedbackId || reply.feedbackId };
    };

    const handlers: FeedbackPromptHandlerCallbacks = {
      reply: replyCallback,
      openFeedbackForm: (options = {}) => {
        const { onScoreSubmit, ...formOptions } = options;
        feedbackLib.openFeedbackForm({
          key: message.featureId,
          title: message.question,
          // Passing handlers.reply directly uses the normal form transport,
          // including its support for empty score acknowledgements.
          onScoreSubmit:
            onScoreSubmit && onScoreSubmit !== replyCallback
              ? onScoreSubmit
              : async (data) => readScoreResponse(await submitReply(data)),
          onSubmit: async (data) => {
            const res = await submitReply(data);
            if (!res?.ok) throw new Error(FEEDBACK_SUBMIT_ERROR);
          },
          onDismiss: () => replyCallback(null),
          position: this.position,
          translations: this.feedbackTranslations,
          ...formOptions,
          onAfterSubmit: options.onAfterSubmit?.bind(options),
        });
      },
    };

    this.feedbackPromptHandler(message, handlers);
  }

  async feedbackPromptEvent(args: {
    event: "received" | "shown" | "dismissed";
    featureId: string;
    promptId: string;
    promptedQuestion: string;
    userId: string;
  }) {
    const payload = {
      action: args.event,
      featureId: args.featureId,
      promptId: args.promptId,
      userId: args.userId,
      promptedQuestion: args.promptedQuestion,
    };

    if (this.enqueueBulkEvent) {
      await this.enqueueBulkEvent({
        type: "prompt-event",
        ...payload,
      });
      this.logger.debug(`queued prompt event`, payload);
      return;
    }

    const res = await this.httpClient.post({
      path: `/feedback/prompt-events`,
      body: payload,
    });
    if (!res.ok) {
      await logResponseError({
        logger: this.logger,
        res,
        message: "prompt event request failed",
        extra: {
          action: payload.action,
          featureId: payload.featureId,
          promptId: payload.promptId,
        },
      });
    }
    this.logger.debug(`sent prompt event`, res);
    return res;
  }

  async getChannel() {
    try {
      return await retryOnThrow(INITIAL_FETCH_RETRY_DELAYS_MS, async () => {
        const res = await this.httpClient.post({
          path: `/feedback/prompting-init`,
          body: {
            userId: this.userId,
          },
        });

        this.logger.debug(`automatic feedback status sent`, res);
        if (!res.ok) {
          try {
            await logResponseError({
              logger: this.logger,
              res,
              message: "automatic feedback init request failed",
            });
          } catch {
            this.logger.error(
              `error initializing automatic feedback`,
              new Error(`unexpected response code: ${res.status}`),
            );
          }
          return;
        }

        const body: { success: boolean; channel?: string } = await res.json();
        if (body.success && body.channel) {
          return body.channel;
        }

        return undefined;
      });
    } catch (e) {
      this.logger.error(`error initializing automatic feedback`, e);
      return;
    }
  }
}
