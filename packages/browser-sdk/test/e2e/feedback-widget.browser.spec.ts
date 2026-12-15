import { randomUUID } from "crypto";

import { expect, Locator, Page, test } from "@playwright/test";

import { InitOptions } from "../../src/client";
import { DEFAULT_TRANSLATIONS } from "../../src/feedback/ui/config/defaultTranslations";
import {
  FeedbackSubmission,
  FeedbackTranslations,
} from "../../src/feedback/ui/types";
import { feedbackContainerId, propagatedEvents } from "../../src/ui/constants";
import { deferred } from "../deferred";

const KEY = randomUUID();
const API_HOST = `https://front.reflag.com`;

const WINDOW_WIDTH = 1280;
const WINDOW_HEIGHT = 720;

declare global {
  interface Window {
    eventsFired: Record<string, boolean>;
    feedbackSubmissions: FeedbackSubmission[];
    requestTestFeedback: () => void;
  }
}

function pick<T>(options: T[]): T {
  return options[Math.floor(Math.random() * options.length)];
}

async function mockAPI(page: Page) {
  await page.route(`${API_HOST}/bulk`, (route) =>
    route.fulfill({ status: 200 }),
  );
  await page.route(`${API_HOST}/flags/evaluated*`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        protocolVersion: 2,
        flagStateVersion: 1,
        flags: {},
      }),
    }),
  );
}

async function getOpenedWidgetContainer(
  page: Page,
  initOptions: Omit<InitOptions, "publishableKey"> = {},
  source: "widget" | "prompt" = "widget",
) {
  await page.goto("http://localhost:8001/test/e2e/empty.html");
  await mockAPI(page);

  // Golden path requests
  await page.evaluate(`
    ;(async () => {
      const { ReflagClient } = await import("/dist/reflag-browser-sdk.mjs");
      const options = ${JSON.stringify(initOptions)};
      window.feedbackSubmissions = [];
      const onAfterSubmit = (data) => window.feedbackSubmissions.push(data);
      let onMessage;
      const reflag = new ReflagClient({
        publishableKey: "${KEY}", user: {id: "foo"}, company: {id: "bar"}, ...options,
        feedback: {
          ...options.feedback,
          autoFeedbackHandler: (_prompt, handlers) => handlers.openFeedbackForm({ onAfterSubmit }),
        },
        eventSourceFactory: () => ({
          addEventListener: (type, handler) => { if (type === "message") onMessage = handler; },
          close: () => {},
        }),
      });
      await reflag.initialize();
      window.requestTestFeedback = () => reflag.requestFeedback({ flagKey: "flag1", title: "baz", onAfterSubmit });
      if ("${source}" === "prompt") {
        onMessage({ data: JSON.stringify({
          question: "baz", promptId: "prompt1", featureId: "feature1",
          showAfter: Date.now() - 1000, showBefore: Date.now() + 60000,
        }) });
      } else {
        window.requestTestFeedback();
      }
    })()
  `);

  return page.locator(`#${feedbackContainerId}`);
}

async function getGiveFeedbackPageContainer(
  page: Page,
  initOptions: Omit<InitOptions, "publishableKey"> = {},
) {
  await page.goto("http://localhost:8001/test/e2e/give-feedback-button.html");
  await mockAPI(page);

  // Golden path requests
  await page.evaluate(`
    ;(async () => {
      const { ReflagClient } = await import("/dist/reflag-browser-sdk.mjs");
      const reflag = new ReflagClient({publishableKey: "${KEY}", user: {id: "foo"}, company: {id: "bar"}, ...${JSON.stringify(initOptions ?? {})}});
      await reflag.initialize();
      console.log("setup clicky", document.querySelector("#give-feedback-button"))
      document.querySelector("#give-feedback-button")?.addEventListener("click", () => {
        console.log("cliked!");
        reflag.requestFeedback({
          flagKey: "flag1",
          title: "baz",
        });
      });
    })()
  `);

  return page.locator(`#${feedbackContainerId}`);
}

async function setScore(container: Locator, score: number) {
  await new Promise((resolve) => setTimeout(resolve, 50)); // allow react to update its state
  await container
    .locator(`#reflag-feedback-score-${score}`)
    .dispatchEvent("click");
}

async function setComment(container: Locator, comment: string) {
  await container.locator("#reflag-feedback-comment-label").fill(comment);
}

async function submitForm(container: Locator) {
  await container.locator(".form-expanded-content").getByRole("button").click();
}

async function isFocusInsideFeedbackDialog(page: Page) {
  return await page.evaluate((containerElementId) => {
    const container = document.querySelector(`#${containerElementId}`);

    if (!container || !container.shadowRoot) return false;

    let activeElement: Element | null = document.activeElement;
    while (activeElement instanceof HTMLElement && activeElement.shadowRoot) {
      const shadowActiveElement = activeElement.shadowRoot.activeElement;
      if (!shadowActiveElement) break;
      activeElement = shadowActiveElement;
    }

    return activeElement ? container.shadowRoot.contains(activeElement) : false;
  }, feedbackContainerId);
}

async function isFeedbackDialogOpen(page: Page) {
  return await page.evaluate((containerElementId) => {
    const container = document.querySelector(`#${containerElementId}`);
    const dialog = container?.shadowRoot?.querySelector(".dialog");
    if (!dialog) return false;

    const modalOpen = dialog.hasAttribute("open");
    let popoverOpen = false;

    try {
      popoverOpen = dialog.matches(":popover-open");
    } catch {
      popoverOpen = false;
    }

    return modalOpen || popoverOpen;
  }, feedbackContainerId);
}

test.beforeEach(async ({ page, browserName }) => {
  // Log any calls to front.reflag.com which aren't mocked by subsequent
  // `page.route` calls. With page.route, the last matching mock takes
  // precedence, so this logs any which may have been missed, and responds
  // with a 200 to prevent an internet request.
  await page.route(/^https:\/\/front\.reflag\.com.*/, async (route) => {
    const meta = `${route.request().method()} ${route.request().url()}`;

    console.debug(`\n Unmocked request:        [${browserName}] > ${meta}`);
    console.debug(`Sent stub mock response: [${browserName}] < ${meta} 200\n`);

    await route.fulfill({ status: 200, body: "{}" });
  });

  // Mock prompting-init as if prompting is `disabled` for all tests.
  await page.route(`${API_HOST}/feedback/prompting-init`, async (route) => {
    await route.fulfill({
      status: 200,
      body: JSON.stringify({ success: false }),
    });
  });
});

test("Opens a feedback widget", async ({ page }) => {
  const container = await getOpenedWidgetContainer(page);

  await expect(container).toBeAttached();
  await expect.poll(() => isFeedbackDialogOpen(page)).toBe(true);
});

test("Opens a feedback widget multiple times in same session", async ({
  page,
}) => {
  const container = await getGiveFeedbackPageContainer(page);

  await page.getByTestId("give-feedback-button").click();
  await expect(container).toBeAttached();
  await expect.poll(() => isFeedbackDialogOpen(page)).toBe(true);

  await container.locator(".dialog .close").click();
  await expect.poll(() => isFeedbackDialogOpen(page)).toBe(false);

  await page.getByTestId("give-feedback-button").click();
  await expect(container).toBeAttached();
  await expect.poll(() => isFeedbackDialogOpen(page)).toBe(true);
});

test("Does not steal focus in DIALOG mode", async ({ page }) => {
  await getGiveFeedbackPageContainer(page, {
    feedback: {
      ui: {
        position: {
          type: "DIALOG",
          placement: "bottom-right",
        },
      },
    },
  });

  await page.getByTestId("give-feedback-button").focus();
  await expect(page.getByTestId("give-feedback-button")).toBeFocused();

  await page.getByTestId("give-feedback-button").click();
  await expect.poll(() => isFeedbackDialogOpen(page)).toBe(true);
  await expect.poll(() => isFocusInsideFeedbackDialog(page)).toBe(false);
});

test("Steals focus in MODAL mode", async ({ page }) => {
  await getGiveFeedbackPageContainer(page, {
    feedback: {
      ui: {
        position: {
          type: "MODAL",
        },
      },
    },
  });

  await page.getByTestId("give-feedback-button").focus();
  await expect(page.getByTestId("give-feedback-button")).toBeFocused();

  await page.getByTestId("give-feedback-button").click();
  await expect.poll(() => isFeedbackDialogOpen(page)).toBe(true);
  await expect(page.getByTestId("give-feedback-button")).not.toBeFocused();
  await expect.poll(() => isFocusInsideFeedbackDialog(page)).toBe(true);
});

test("Opens a feedback widget in the bottom right by default", async ({
  page,
}) => {
  const container = await getOpenedWidgetContainer(page);

  await expect(container).toBeAttached();

  // Attachment happens before the entrance animation has reached its position.
  await expect(async () => {
    const bbox = await container.locator(".dialog").boundingBox();
    expect(bbox?.x).toEqual(WINDOW_WIDTH - bbox!.width - 16);
    expect(bbox?.y).toBeGreaterThan(WINDOW_HEIGHT - bbox!.height - 30); // Account for browser differences
    expect(bbox?.y).toBeLessThan(WINDOW_HEIGHT - bbox!.height);
  }).toPass({ timeout: 5000 });
});

test("Opens a feedback widget in the correct position when overridden", async ({
  page,
}) => {
  const container = await getOpenedWidgetContainer(page, {
    feedback: {
      ui: {
        position: {
          type: "DIALOG",
          placement: "top-left",
        },
      },
    },
  });

  await expect(container).toBeAttached();

  await expect(async () => {
    const bbox = await container.locator(".dialog").boundingBox();
    expect(bbox?.x).toEqual(16);
    expect(bbox?.y).toBeGreaterThan(0); // Account for browser differences
    expect(bbox?.y).toBeLessThanOrEqual(16);
  }).toPass({ timeout: 5000 });
});

test("Opens a feedback widget with the correct translations", async ({
  page,
}) => {
  const translations: Partial<FeedbackTranslations> = {
    ScoreStatusDescription: "Choisissez une note et laissez un commentaire",
    ScoreVeryDissatisfiedLabel: "Très insatisfait",
    ScoreDissatisfiedLabel: "Insatisfait",
    ScoreNeutralLabel: "Neutre",
    ScoreSatisfiedLabel: "Satisfait",
    ScoreVerySatisfiedLabel: "Très satisfait",
    SendButton: "Envoyer",
  };

  const container = await getOpenedWidgetContainer(page, {
    feedback: {
      ui: {
        translations,
      },
    },
  });

  await expect(container).toBeAttached();
  await expect(container).toContainText(translations.ScoreStatusDescription!);
  await expect(container).toContainText(
    translations.ScoreVeryDissatisfiedLabel!,
  );
  await expect(container).toContainText(translations.ScoreDissatisfiedLabel!);
  await expect(container).toContainText(translations.ScoreNeutralLabel!);
  await expect(container).toContainText(translations.ScoreSatisfiedLabel!);
  await expect(container).toContainText(translations.ScoreVerySatisfiedLabel!);
  await expect(container).toContainText(translations.SendButton!);
});

test("Sends a request when choosing a score immediately", async ({ page }) => {
  const expectedScore = pick([1, 2, 3, 4, 5]);
  let sentJSON: object | null = null;

  await page.route(`${API_HOST}/feedback`, async (route) => {
    sentJSON = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      body: JSON.stringify({ feedbackId: "123" }),
      contentType: "application/json",
    });
  });

  const container = await getOpenedWidgetContainer(page);
  await setScore(container, expectedScore);

  await expect
    .poll(() => sentJSON)
    .toEqual({
      companyId: "bar",
      key: "flag1",
      score: expectedScore,
      question: "baz",
      userId: "foo",
      source: "widget",
    });
});

test("Shows a success message after submitting a score", async ({ page }) => {
  await page.route(`${API_HOST}/feedback`, async (route) => {
    await route.fulfill({
      status: 200,
      body: JSON.stringify({ feedbackId: "123" }),
      contentType: "application/json",
    });
  });

  const container = await getOpenedWidgetContainer(page);

  await expect(
    container.getByText(DEFAULT_TRANSLATIONS.ScoreStatusDescription),
  ).toHaveCSS("opacity", "1");
  await expect(
    container.getByText(DEFAULT_TRANSLATIONS.ScoreStatusReceived),
  ).toHaveCSS("opacity", "0");

  await setScore(container, 3);

  await expect(
    container.getByText(DEFAULT_TRANSLATIONS.ScoreStatusDescription),
  ).toHaveCSS("opacity", "0");
  await expect(
    container.getByText(DEFAULT_TRANSLATIONS.ScoreStatusReceived),
  ).toHaveCSS("opacity", "1");
});

test("Updates the score on every change", async ({ page }) => {
  let lastSentJSON: object | null = null;

  await page.route(`${API_HOST}/feedback`, async (route) => {
    lastSentJSON = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      body: JSON.stringify({ feedbackId: "123" }),
      contentType: "application/json",
    });
  });

  const container = await getOpenedWidgetContainer(page);

  await setScore(container, 1);
  await setScore(container, 5);
  await setScore(container, 3);

  await expect
    .poll(() => lastSentJSON)
    .toEqual({
      feedbackId: "123",
      companyId: "bar",
      key: "flag1",
      question: "baz",
      score: 3,
      userId: "foo",
      source: "widget",
    });
});

test("Shows the comment field after submitting a score", async ({ page }) => {
  await page.route(`${API_HOST}/feedback`, async (route) => {
    await route.fulfill({
      status: 200,
      body: JSON.stringify({ feedbackId: "123" }),
      contentType: "application/json",
    });
  });

  const container = await getOpenedWidgetContainer(page);

  await expect(container.locator(".form-expanded-content")).toHaveCSS(
    "opacity",
    "0",
  );

  await setScore(container, 1);

  await expect(container.locator(".form-expanded-content")).toHaveCSS(
    "opacity",
    "1",
  );
});

test("Sends a request with both the score and comment when submitting", async ({
  page,
}) => {
  const expectedComment = `This is my comment: ${Math.random()}`;
  const expectedScore = pick([1, 2, 3, 4, 5]);

  let sentJSON: object | null = null;

  await page.route(`${API_HOST}/feedback`, async (route) => {
    sentJSON = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      body: JSON.stringify({ feedbackId: "123" }),
      contentType: "application/json",
    });
  });

  const container = await getOpenedWidgetContainer(page);

  await setScore(container, expectedScore);
  await setComment(container, expectedComment);
  await submitForm(container);

  expect(sentJSON).toEqual({
    comment: expectedComment,
    score: expectedScore,
    companyId: "bar",
    question: "baz",
    key: "flag1",
    feedbackId: "123",
    userId: "foo",
    source: "widget",
  });
});

test("Shows a success message after submitting", async ({ page }) => {
  await page.route(`${API_HOST}/feedback`, async (route) => {
    await route.fulfill({
      status: 200,
      body: JSON.stringify({ feedbackId: "123" }),
      contentType: "application/json",
    });
  });

  const container = await getOpenedWidgetContainer(page);

  await setScore(container, 3);
  await setComment(container, "Test comment!");
  await submitForm(container);

  await expect(
    container.getByText(DEFAULT_TRANSLATIONS.SuccessMessage),
  ).toBeVisible();
});

test("Closes the dialog shortly after submitting", async ({ page }) => {
  await page.route(`${API_HOST}/feedback`, async (route) => {
    await route.fulfill({
      status: 200,
      body: JSON.stringify({ feedbackId: "123" }),
      contentType: "application/json",
    });
  });

  const container = await getOpenedWidgetContainer(page);

  await setScore(container, 3);
  await setComment(container, "Test comment!");
  await submitForm(container);

  await expect.poll(() => isFeedbackDialogOpen(page)).toBe(false);
});

for (const source of ["widget", "prompt"] as const) {
  test.describe(`${source} feedback submission callback`, () => {
    const saved = { question: "baz", score: 4, feedbackId: "123", comment: "" };
    const submissions = (page: Page) =>
      page.evaluate(() => window.feedbackSubmissions);

    test.beforeEach(async ({ page }) => {
      await page.route(`${API_HOST}/feedback`, (route) =>
        route.fulfill({ json: { feedbackId: "123" } }),
      );
    });

    test("reports the latest saved score on close, without a draft comment", async ({
      page,
    }) => {
      const container = await getOpenedWidgetContainer(
        page,
        { feedback: { ui: { position: { type: "MODAL" } } } },
        source,
      );
      await setScore(container, 2);
      await setScore(container, 4);
      await setComment(container, "Unsubmitted draft");
      await expect(
        container.locator(".form-expanded-content button"),
      ).toBeEnabled();
      expect(await submissions(page)).toEqual([]);
      await page.keyboard.press("Escape");
      await expect.poll(() => submissions(page)).toEqual([saved]);
    });

    test("an older score finishing last does not replace the latest rating", async ({
      page,
    }) => {
      const firstSave = deferred<void>();
      await page.route(`${API_HOST}/feedback`, async (route) => {
        const { score } = route.request().postDataJSON();
        if (score === 2) await firstSave.promise;
        await route.fulfill({
          json: { feedbackId: score === 2 ? "old" : "123" },
        });
      });
      const container = await getOpenedWidgetContainer(page, {}, source);
      await setScore(container, 2);
      await setScore(container, 4);
      await expect(
        container.getByText(DEFAULT_TRANSLATIONS.ScoreStatusReceived),
      ).toHaveCSS("opacity", "1");
      await container.locator(".dialog .close").click();
      expect(await submissions(page)).toEqual([]);
      firstSave.resolve();
      await expect.poll(() => submissions(page)).toEqual([saved]);
    });

    test("keeps an acknowledged score without an ID when a later save fails", async ({
      page,
    }) => {
      await page.route(`${API_HOST}/feedback`, (route) =>
        route.request().postDataJSON().score === 4
          ? route.fulfill({ json: { success: true } })
          : route.fulfill({ status: 500, json: { message: "Unavailable" } }),
      );
      const container = await getOpenedWidgetContainer(page, {}, source);
      await setScore(container, 4);
      await expect(
        container.getByText(DEFAULT_TRANSLATIONS.ScoreStatusReceived),
      ).toHaveCSS("opacity", "1");
      await setScore(container, 2);
      await expect(container.locator(".error")).toBeVisible();
      await expect(
        container.locator(".form-expanded-content button"),
      ).toBeEnabled();
      await container.locator(".dialog .close").click();
      await expect
        .poll(() => submissions(page))
        .toEqual([{ question: "baz", score: 4, comment: "" }]);
    });

    test("Send reuses the saved ID after an overlapping rating fails", async ({
      page,
    }) => {
      const firstSave = deferred<void>();
      const sent = deferred<FeedbackSubmission>();
      await page.route(`${API_HOST}/feedback`, async (route) => {
        const data = route.request().postDataJSON();
        if (data.comment) sent.resolve(data);
        else if (data.score === 4) await firstSave.promise;
        else
          return route.fulfill({
            status: 500,
            json: { message: "Unavailable" },
          });
        await route.fulfill({ json: { feedbackId: "123" } });
      });
      const container = await getOpenedWidgetContainer(page, {}, source);
      await setScore(container, 4);
      await setScore(container, 2);
      await expect(container.locator(".error")).toBeVisible();
      await expect(
        container.locator(".form-expanded-content button"),
      ).toBeDisabled();
      firstSave.resolve();
      await setComment(container, "Changed my mind");
      await submitForm(container);
      const expected = { ...saved, score: 2, comment: "Changed my mind" };
      expect(await sent.promise).toMatchObject(expected);
      await expect.poll(() => submissions(page)).toEqual([expected]);
    });

    test("closing after a failed Send reports only the saved score", async ({
      page,
    }) => {
      await page.route(`${API_HOST}/feedback`, (route) =>
        route.request().postDataJSON().comment
          ? route.fulfill({ status: 500, json: { message: "Unavailable" } })
          : route.fallback(),
      );
      const container = await getOpenedWidgetContainer(page, {}, source);
      await setScore(container, 4);
      await setComment(container, "Not saved");
      await submitForm(container);
      await expect(container.locator(".error")).toBeVisible();
      expect(await submissions(page)).toEqual([]);
      await container.locator(".dialog .close").click();
      await expect.poll(() => submissions(page)).toEqual([saved]);
    });

    test("reports Send once, not again on auto-close", async ({ page }) => {
      const container = await getOpenedWidgetContainer(page, {}, source);
      await setScore(container, 4);
      await setComment(container, "Useful!");
      await submitForm(container);
      const expected = [{ ...saved, comment: "Useful!" }];
      await expect.poll(() => submissions(page)).toEqual(expected);
      await expect.poll(() => isFeedbackDialogOpen(page)).toBe(false);
      expect(await submissions(page)).toEqual(expected);
    });

    test("closing during Send waits for the submitted comment", async ({
      page,
    }) => {
      const pending = deferred<void>();
      const started = deferred<void>();
      await page.route(`${API_HOST}/feedback`, async (route) => {
        if (route.request().postDataJSON().comment) {
          started.resolve();
          await pending.promise;
        }
        await route.fulfill({ json: { feedbackId: "123" } });
      });
      const container = await getOpenedWidgetContainer(page, {}, source);
      await setScore(container, 4);
      await setComment(container, "Useful!");
      await submitForm(container);
      await started.promise;
      await container.locator(".dialog .close").click();
      expect(await submissions(page)).toEqual([]);
      pending.resolve();
      await expect
        .poll(() => submissions(page))
        .toEqual([{ ...saved, comment: "Useful!" }]);
    });

    test("replacement waits for a pending score save and does not notify for the empty new form", async ({
      page,
    }) => {
      const pending = deferred<void>();
      const started = deferred<void>();
      await page.route(`${API_HOST}/feedback`, async (route) => {
        started.resolve();
        await pending.promise;
        await route.fulfill({ json: { feedbackId: "123" } });
      });
      const container = await getOpenedWidgetContainer(page, {}, source);
      await setScore(container, 4);
      await started.promise;
      await page.evaluate(() => window.requestTestFeedback());
      await expect(
        container.locator("#reflag-feedback-score-4"),
      ).not.toBeChecked();
      expect(await submissions(page)).toEqual([]);
      pending.resolve();
      await expect.poll(() => submissions(page)).toEqual([saved]);
      await container.locator(".dialog .close").click();
      expect(await submissions(page)).toEqual([saved]);
    });
  });
}

test("Blocks event propagation to the containing document", async ({
  page,
}) => {
  const container = await getOpenedWidgetContainer(page);
  const textarea = container.locator('textarea[name="comment"]');

  await page.evaluate(
    ({ trackedEvents }) => {
      window.eventsFired = {};

      for (const event of trackedEvents) {
        document.addEventListener(event, () => {
          window.eventsFired[event] = true;
        });
      }
    },
    { trackedEvents: propagatedEvents },
  );

  await textarea.focus();
  // Fires 'keydown', 'keyup' and 'keypress' events
  await page.keyboard.type("Hello World");

  const firedEvents = await page.evaluate(() => {
    return window.eventsFired;
  });

  // No events are allowed to fire, object should be empty
  expect(firedEvents).toEqual({});
});
