import { afterEach, expect, test, vi } from "vitest";

import { ReflagClient } from "../src/client";
import { AutoFeedback } from "../src/feedback/feedback";
import * as feedbackUi from "../src/feedback/ui";
import { createFeedbackSubmissionHandlers } from "../src/feedback/ui/createFeedbackSubmissionHandlers";
import type { FeedbackScoreSubmission } from "../src/feedback/ui/types";
import { HttpClient } from "../src/httpClient";
import { deferred } from "./deferred";
import { testLogger } from "./testLogger";

const data = { question: "How was it?", score: 4, comment: "Useful!" };

afterEach(() => vi.restoreAllMocks());

async function openTestForm(
  source:
    | "manual"
    | "automated"
    | "offline"
    | "override"
    | "direct"
    | "disabled",
) {
  const open = vi
    .spyOn(feedbackUi, "openFeedbackForm")
    .mockImplementation(() => undefined);
  const onAfterSubmit = vi.fn();
  // Methods on a class prototype must retain the caller's options as `this`.
  const options = Object.create({ onAfterSubmit });
  options.flagKey = "flag";
  if (source !== "manual" && source !== "offline") {
    const auto = new AutoFeedback(
      "https://front.reflag.com",
      testLogger,
      new HttpClient("test-key"),
      (_prompt, handlers) => {
        if (source === "disabled") options.onScoreSubmit = undefined;
        if (source === "direct") options.onScoreSubmit = handlers.reply;
        if (source === "override")
          options.onScoreSubmit = (score: FeedbackScoreSubmission) =>
            handlers.reply(score);
        handlers.openFeedbackForm(options);
      },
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
  } else {
    const client = new ReflagClient({
      publishableKey: "test-key",
      user: { id: "user" },
      offline: source === "offline",
      logger: testLogger,
    });
    client.requestFeedback(options);
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
  }
  const setScoreState = vi.fn();
  const form = createFeedbackSubmissionHandlers(
    open.mock.calls[0]![0],
    setScoreState,
  );
  return { form, onAfterSubmit, options, setScoreState };
}

test.each(["manual", "automated"] as const)(
  "%s feedback rejects a failed Send without notifying, then allows retry",
  async (source) => {
    const post = vi
      .spyOn(HttpClient.prototype, "post")
      .mockImplementation(async () => Response.json({ success: true }));
    const { form, onAfterSubmit, options } = await openTestForm(source);
    post.mockResolvedValueOnce(
      Response.json({ message: "Unavailable" }, { status: 500 }),
    );
    await expect(form.onSubmit(data)).rejects.toThrow(
      "Couldn't submit feedback",
    );
    expect(onAfterSubmit).not.toHaveBeenCalled();

    await form.onSubmit(data);
    expect(onAfterSubmit).toHaveBeenCalledExactlyOnceWith(data);
    expect(onAfterSubmit.mock.contexts[0]).toBe(options);
  },
);

test("an explicitly disabled automated autosave only posts on Send", async () => {
  const post = vi
    .spyOn(HttpClient.prototype, "post")
    .mockImplementation(async () => Response.json({ success: true }));
  const { form, onAfterSubmit } = await openTestForm("disabled");
  post.mockClear();
  await form.onScoreSubmit({ question: data.question, score: 4 });
  expect(post).not.toHaveBeenCalled();
  await form.onSubmit(data);
  expect(post).toHaveBeenCalledOnce();
  expect(onAfterSubmit).toHaveBeenCalledExactlyOnceWith(data);
});

test.each([
  ["direct", 200],
  ["direct", 204],
  ["override", 200],
  ["override", 204],
] as const)(
  "%s handlers.reply accepts an empty initial HTTP %i response",
  async (source, status) => {
    const post = vi
      .spyOn(HttpClient.prototype, "post")
      .mockResolvedValue(new Response());
    const { form, onAfterSubmit } = await openTestForm(source);
    post.mockResolvedValueOnce(new Response(null, { status }));
    await form.onScoreSubmit({ question: data.question, score: 4 });
    form.onClose();
    expect(onAfterSubmit).toHaveBeenCalledExactlyOnceWith({
      ...data,
      comment: "",
    });
  },
);

test.each([200, 204])(
  "a handlers.reply override keeps the saved ID on an empty HTTP %i update",
  async (status) => {
    const post = vi
      .spyOn(HttpClient.prototype, "post")
      .mockImplementation(async () => Response.json({ success: true }));
    const { form, onAfterSubmit } = await openTestForm("override");
    post
      .mockResolvedValueOnce(Response.json({ feedbackId: "123" }))
      .mockResolvedValueOnce(new Response(null, { status }));
    await form.onScoreSubmit({ question: data.question, score: 2 });
    await form.onScoreSubmit({ question: data.question, score: 4 });
    expect(post.mock.lastCall![0].body).toMatchObject({
      feedbackId: "123",
      score: 4,
    });
    form.onClose();
    expect(onAfterSubmit).toHaveBeenCalledExactlyOnceWith({
      ...data,
      feedbackId: "123",
      comment: "",
    });
  },
);

test("a failed handlers.reply override cannot replace a saved rating on close", async () => {
  const post = vi
    .spyOn(HttpClient.prototype, "post")
    .mockImplementation(async () => Response.json({ success: true }));
  const { form, onAfterSubmit } = await openTestForm("override");
  await form.onScoreSubmit({ question: data.question, score: 4 });
  post.mockResolvedValueOnce(new Response(null, { status: 500 }));
  await expect(
    form.onScoreSubmit({ question: data.question, score: 2 }),
  ).rejects.toThrow("Couldn't submit feedback");
  form.onClose();
  expect(onAfterSubmit).toHaveBeenCalledExactlyOnceWith({
    ...data,
    comment: "",
  });
});

test.each([undefined, "123"])(
  "an empty HTTP 200 acknowledges a score with previous ID %s",
  async (previousId) => {
    const post = vi.spyOn(HttpClient.prototype, "post");
    const { form, onAfterSubmit } = await openTestForm("manual");
    if (previousId) {
      post.mockResolvedValueOnce(Response.json({ feedbackId: previousId }));
      await form.onScoreSubmit({ question: data.question, score: 2 });
    }
    post.mockResolvedValueOnce(new Response(""));
    await form.onScoreSubmit({ question: data.question, score: 4 });
    form.onClose();
    expect(onAfterSubmit).toHaveBeenCalledExactlyOnceWith({
      ...data,
      feedbackId: previousId,
      comment: "",
    });
  },
);

test.each([
  ["manual", "Send"],
  ["manual", "close"],
  ["direct", "close"],
] as const)(
  "%s %s uses the latest rating and the ID from an overlapping earlier save",
  async (source, action) => {
    const first = deferred<Response>();
    const post = vi
      .spyOn(HttpClient.prototype, "post")
      .mockResolvedValue(new Response());
    const { form, onAfterSubmit, setScoreState } = await openTestForm(source);
    post
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValueOnce(new Response(""))
      .mockResolvedValueOnce(Response.json({ success: true }));
    const pending = form.onScoreSubmit({ question: data.question, score: 2 });
    await form.onScoreSubmit({ question: data.question, score: 4 });
    expect(setScoreState).toHaveBeenLastCalledWith("submitting");
    if (action === "close") form.onClose();
    expect(onAfterSubmit).not.toHaveBeenCalled();
    first.resolve(Response.json({ feedbackId: "123" }));
    await pending;
    if (action === "Send") {
      expect(setScoreState).toHaveBeenLastCalledWith("submitted");
      await form.onSubmit(data);
      expect(post.mock.calls[2]![0].body).toMatchObject({
        feedbackId: "123",
        score: 4,
      });
    }
    expect(onAfterSubmit).toHaveBeenCalledExactlyOnceWith({
      ...data,
      feedbackId: "123",
      comment: action === "Send" ? data.comment : "",
    });
  },
);

test("a superseded pending save does not block retry but close still waits for it", async () => {
  const first = deferred<Response>();
  vi.spyOn(HttpClient.prototype, "post")
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValueOnce(Response.json({ feedbackId: "A" }))
    .mockResolvedValueOnce(new Response(null, { status: 500 }));
  const { form, onAfterSubmit, setScoreState } = await openTestForm("manual");
  const pending = form.onScoreSubmit({ question: data.question, score: 2 });
  await form.onScoreSubmit({ question: data.question, score: 4 });
  await expect(
    form.onScoreSubmit({ question: data.question, score: 3 }),
  ).rejects.toThrow();
  expect(setScoreState).toHaveBeenLastCalledWith("idle");
  form.onClose();
  expect(onAfterSubmit).not.toHaveBeenCalled();
  first.resolve(Response.json({ feedbackId: "B" }));
  await pending;
  expect(onAfterSubmit).toHaveBeenCalledExactlyOnceWith({
    ...data,
    feedbackId: "A",
    comment: "",
  });
});

test.each(["Send", "close"])(
  "%s keeps the ID used by an acknowledged update when an older save finishes last",
  async (action) => {
    const second = deferred<Response>();
    const post = vi
      .spyOn(HttpClient.prototype, "post")
      .mockResolvedValueOnce(Response.json({ feedbackId: "A" }))
      .mockImplementationOnce(() => second.promise)
      .mockResolvedValueOnce(new Response(""))
      .mockResolvedValueOnce(Response.json({ success: true }));
    const { form, onAfterSubmit } = await openTestForm("manual");
    const first = form.onScoreSubmit({ question: data.question, score: 2 });
    const pending = form.onScoreSubmit({ question: data.question, score: 3 });
    await first;
    await form.onScoreSubmit({ question: data.question, score: 4 });
    expect(post.mock.calls[2]![0].body.feedbackId).toBe("A");
    second.resolve(Response.json({ feedbackId: "B" }));
    await pending;
    if (action === "Send") {
      await form.onSubmit(data);
      expect(post.mock.calls[3]![0].body.feedbackId).toBe("A");
    }
    form.onClose();
    expect(onAfterSubmit).toHaveBeenCalledExactlyOnceWith({
      ...data,
      feedbackId: "A",
      comment: action === "Send" ? data.comment : "",
    });
  },
);

test.each(["Send", "close"])(
  "a throwing callback cannot interrupt %s or cause a second notification",
  async (action) => {
    const error = new Error("callback failed");
    const report = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const onAfterSubmit = vi.fn(() => {
      throw error;
    });
    const onClose = vi.fn();
    const form = createFeedbackSubmissionHandlers(
      {
        key: "flag",
        onSubmit: vi.fn(),
        onScoreSubmit: async () => ({ feedbackId: "123" }),
        onAfterSubmit,
        onClose,
      },
      vi.fn(),
    );
    await form.onScoreSubmit(data);
    if (action === "Send") await form.onSubmit(data);
    form.onClose();

    expect(onAfterSubmit).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledWith(
      expect.stringContaining("onAfterSubmit"),
      error,
    );
  },
);

test("offline Send still notifies without making a request", async () => {
  const post = vi.spyOn(HttpClient.prototype, "post");
  const { form, onAfterSubmit } = await openTestForm("offline");
  await form.onSubmit(data);
  expect(post).not.toHaveBeenCalled();
  expect(onAfterSubmit).toHaveBeenCalledExactlyOnceWith(data);
});
