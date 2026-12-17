import { expect, test } from "vitest";
import { reactive } from "vue";

import { ReflagClient } from "@reflag/browser-sdk";

test("switching context through a reactive client clears the previous user's flags", async () => {
  const client = new ReflagClient({
    publishableKey: "reactive-client",
    offline: true,
    toolbar: false,
    feedback: { enableAutoFeedback: false },
    bootstrappedState: {
      protocolVersion: 2,
      context: { user: { id: "alice" } },
      flags: {
        release: {
          value: true,
          resolved: true,
          variantKey: "true",
          sourceVersionId: "v1",
          errors: [],
          ruleResults: [],
        },
      },
    },
  });
  await client.initialize();
  await reactive(client).setContext({ user: { id: "bob" } });
  expect(client.getFlagResults()).toEqual({});
  expect(client.getState()).toBe("initialized");
  await client.stop();
});
