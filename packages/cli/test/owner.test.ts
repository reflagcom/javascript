import { beforeEach, expect, it, vi } from "vitest";

import { resolveOwnerUserId } from "../services/owner.js";
import { authStore } from "../stores/auth.js";
import { authRequest } from "../utils/auth.js";

vi.mock("../utils/auth.js", () => ({ authRequest: vi.fn() }));
vi.mock("../stores/auth.js", () => ({
  authStore: { isUsingApiKey: vi.fn() },
}));

const request = vi.mocked(authRequest);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(authStore.isUsingApiKey).mockReturnValue(false);
});

it("resolves me to the signed-in user", async () => {
  request.mockResolvedValueOnce({ user: { id: "u-me", email: "a@b.c" } });
  await expect(resolveOwnerUserId("me")).resolves.toBe("u-me");
  expect(request).toHaveBeenCalledWith("/bootstrap");
});

it("refuses me with an API key", async () => {
  vi.mocked(authStore.isUsingApiKey).mockReturnValue(true);
  await expect(resolveOwnerUserId("me")).rejects.toThrow(
    "needs a personal login",
  );
  expect(request).not.toHaveBeenCalled();
});

it("clears, passes IDs through and rejects emails without requests", async () => {
  await expect(resolveOwnerUserId("")).resolves.toBeNull();
  await expect(resolveOwnerUserId("u-1")).resolves.toBe("u-1");
  await expect(resolveOwnerUserId("a@b.c")).rejects.toThrow("by email");
  expect(request).not.toHaveBeenCalled();
});
