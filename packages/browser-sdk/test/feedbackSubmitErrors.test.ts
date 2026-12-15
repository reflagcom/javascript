import { afterEach, expect, test, vi } from "vitest";

import { ReflagClient } from "../src/client";
import { AutoFeedback } from "../src/feedback/feedback";
import * as feedbackUi from "../src/feedback/ui";
import { withFeedbackSubmissionCallback } from "../src/feedback/ui/withFeedbackSubmissionCallback";
import { HttpClient } from "../src/httpClient";
import { testLogger } from "./testLogger";

const data = { question: "How was it?", score: 4, comment: "Useful!" };

afterEach(() => vi.restoreAllMocks());

test.each(["manual", "automated"] as const)(
  "%s feedback rejects a failed Send without notifying, then allows retry",
  async (source) => {
    const open = vi
      .spyOn(feedbackUi, "openFeedbackForm")
      .mockImplementation(() => undefined);
    const onAfterSubmit = vi.fn();
    const post = vi
      .spyOn(HttpClient.prototype, "post")
      .mockImplementation(async () => Response.json({ success: true }));

    if (source === "manual") {
      const client = new ReflagClient({
        publishableKey: "test-key",
        user: { id: "user" },
        logger: testLogger,
      });
      client.requestFeedback({ flagKey: "flag", onAfterSubmit });
      await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
    } else {
      const auto = new AutoFeedback(
        "https://front.reflag.com",
        testLogger,
        new HttpClient("test-key"),
        (_prompt, handlers) => handlers.openFeedbackForm({ onAfterSubmit }),
        "user",
      );
      await auto.triggerFeedbackPrompt(
        "user",
        {
          question: data.question,
          promptId: "prompt",
          featureId: "feature",
          showAfter: new Date(),
          showBefore: new Date(Date.now() + 60000),
        },
        vi.fn(),
      );
    }

    const { onSubmit } = withFeedbackSubmissionCallback(open.mock.calls[0]![0]);
    post.mockResolvedValueOnce(
      Response.json({ message: "Unavailable" }, { status: 500 }),
    );
    await expect(onSubmit(data)).rejects.toThrow("Couldn't submit feedback");
    expect(onAfterSubmit).not.toHaveBeenCalled();

    await onSubmit(data);
    expect(onAfterSubmit).toHaveBeenCalledExactlyOnceWith(data);
  },
);

test("offline Send still notifies without making a request", async () => {
  const open = vi
    .spyOn(feedbackUi, "openFeedbackForm")
    .mockImplementation(() => undefined);
  const post = vi.spyOn(HttpClient.prototype, "post");
  const onAfterSubmit = vi.fn();
  const client = new ReflagClient({
    publishableKey: "test-key",
    user: { id: "user" },
    offline: true,
    logger: testLogger,
  });
  client.requestFeedback({ flagKey: "flag", onAfterSubmit });
  await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());

  const { onSubmit } = withFeedbackSubmissionCallback(open.mock.calls[0]![0]);
  await onSubmit(data);
  expect(post).not.toHaveBeenCalled();
  expect(onAfterSubmit).toHaveBeenCalledExactlyOnceWith(data);
});
