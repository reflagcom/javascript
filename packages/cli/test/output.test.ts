import { expect, it, vi } from "vitest";

const spinner = {
  isSpinning: false,
  start: vi.fn(function (this: typeof spinner) {
    this.isSpinning = true;
    return this;
  }),
  stop: vi.fn(function (this: typeof spinner) {
    this.isSpinning = false;
    return this;
  }),
  succeed: vi.fn(),
  fail: vi.fn(),
};
vi.mock("ora", () => ({ default: () => spinner }));

it("stops a running spinner while signing in, then restarts it", async () => {
  const { step, withoutSpinner } = await import("../utils/output.js");

  await step("Tag", "Loading...", async () => {
    expect(spinner.isSpinning).toBe(true);
    await withoutSpinner(async () => {
      expect(spinner.isSpinning).toBe(false);
    });
    expect(spinner.isSpinning).toBe(true);
  });
});

it("also pauses spinners started outside step(), e.g. by init", async () => {
  const { startSpinner, withoutSpinner } = await import("../utils/output.js");

  startSpinner("Loading organizations and apps...");
  await withoutSpinner(async () => {
    expect(spinner.isSpinning).toBe(false);
  });
  expect(spinner.isSpinning).toBe(true);
});
