import { beforeEach, expect, it, vi } from "vitest";

import { parseAttribute } from "../commands/entities.js";
import { getApi } from "../services/api.js";
import { type App, resolveEnvironment } from "../services/apps.js";
import { deleteEntity } from "../services/flags.js";

vi.mock("../utils/auth.js", () => ({ authRequest: vi.fn() }));
vi.mock("../services/api.js", () => ({ getApi: vi.fn() }));

const api = { deleteCompany: vi.fn(), deleteUser: vi.fn() };
vi.mocked(getApi).mockReturnValue(api as never);

beforeEach(() => vi.clearAllMocks());

it("keeps a company's users unless --delete-users is passed", async () => {
  await deleteEntity("company", "app", "env", "acme");
  expect(api.deleteCompany).toHaveBeenCalledWith(
    expect.objectContaining({ companyId: "acme", deleteUsers: false }),
  );
  await deleteEntity("company", "app", "env", "acme", { deleteUsers: true });
  expect(api.deleteCompany).toHaveBeenLastCalledWith(
    expect.objectContaining({ deleteUsers: true }),
  );
});

it("rejects an empty --env instead of falling back to production", () => {
  const app = {
    name: "App",
    environments: [{ id: "env-prod", name: "Production", isProduction: true }],
  } as unknown as App;
  expect(resolveEnvironment(app).id).toBe("env-prod");
  expect(() => resolveEnvironment(app, "")).toThrow("--env is empty");
  expect(() => resolveEnvironment(app, "  ")).toThrow("--env is empty");
});

it("refuses attribute numbers that wouldn't be stored exactly", () => {
  expect(parseAttribute("plan=3")).toEqual({ plan: 3 });
  expect(parseAttribute('id="9007199254740993"')).toEqual({
    id: "9007199254740993",
  });
  for (const raw of [
    "id=9007199254740993",
    "big=1e309",
    'meta={"id":9007199254740993}',
  ]) {
    expect(() => parseAttribute(raw)).toThrow("can't be stored exactly");
  }
});
