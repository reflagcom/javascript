import { expect, it } from "vitest";

import type { FlagTargeting } from "@reflag/management-sdk";

import {
  describeFilter,
  describeRules,
  summarizeTargeting,
} from "../utils/targeting.js";

it("describes nested rules readably", () => {
  expect(
    describeFilter({
      type: "group",
      operator: "and",
      filters: [
        {
          type: "context",
          field: "company.plan",
          operator: "ANY_OF",
          values: ["pro", "enterprise"],
        },
        {
          type: "group",
          operator: "or",
          filters: [
            { type: "context", field: "user.beta", operator: "IS_TRUE" },
            {
              type: "negation",
              filter: {
                type: "context",
                field: "company.region",
                operator: "IS",
                values: ["eu"],
              },
            },
          ],
        },
        {
          type: "rolloutPercentage",
          key: "my-flag",
          partialRolloutAttribute: "company.id",
          partialRolloutThreshold: 25_000,
        },
      ],
    }),
  ).toBe(
    "company.plan is any of pro, enterprise and (user.beta is true or not (company.region is eu)) and 25% of company.id",
  );
});

it("describes constants and relative dates", () => {
  expect(describeFilter({ type: "constant", value: true })).toBe("everyone");
  expect(
    describeFilter({
      type: "context",
      field: "company.createdAt",
      operator: "AFTER",
      values: ["30"],
    }),
  ).toBe("company.createdAt is within the last 30 days");
  expect(
    describeFilter({
      type: "context",
      field: "company.createdAt",
      operator: "BEFORE",
      values: ["30"],
    }),
  ).toBe("company.createdAt is more than 30 days ago");
});

it("summarizes targeting", () => {
  const targeting: FlagTargeting = {
    flagKey: "f",
    version: 3,
    targetingMode: "some",
    updatedAt: new Date(),
    effectiveRules: [
      { filter: { type: "constant", value: true } },
      { filter: { type: "constant", value: false } },
    ],
    specificTargets: { true: { companyIds: ["c1"], userIds: [] } },
  };
  expect(summarizeTargeting(targeting)).toBe("some: 2 rules, 1 company");
  expect(describeRules(targeting)).toEqual(["everyone", "no one"]);
  expect(summarizeTargeting({ ...targeting, targetingMode: "everyone" })).toBe(
    "everyone",
  );
});

it("describes absolute date cutoffs as inclusive, like the evaluator", () => {
  expect(
    describeFilter({
      type: "context",
      field: "company.createdAt",
      operator: "DATE_AFTER",
      values: ["2026-01-01"],
    } as never),
  ).toContain("is on or after");
  expect(
    describeFilter({
      type: "context",
      field: "company.createdAt",
      operator: "DATE_BEFORE",
      values: ["2026-01-01"],
    } as never),
  ).toContain("is on or before");
});
