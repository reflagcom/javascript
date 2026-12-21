import { beforeEach, expect, it, vi } from "vitest";

import { resolveOwner } from "../services/owner.js";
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
  await expect(resolveOwner("me")).resolves.toEqual({ ownerUserId: "u-me" });
  expect(request).toHaveBeenCalledWith("/bootstrap");
});

it("refuses me with an API key", async () => {
  vi.mocked(authStore.isUsingApiKey).mockReturnValue(true);
  await expect(resolveOwner("me")).rejects.toThrow("needs a personal login");
  expect(request).not.toHaveBeenCalled();
});

it("sends emails for the API to match and passes IDs through, without requests", async () => {
  await expect(resolveOwner("")).resolves.toEqual({ ownerUserId: null });
  await expect(resolveOwner("u-1")).resolves.toEqual({ ownerUserId: "u-1" });
  await expect(resolveOwner(" Jane@Acme.com ")).resolves.toEqual({
    ownerEmail: "Jane@Acme.com",
  });
  expect(request).not.toHaveBeenCalled();
});
