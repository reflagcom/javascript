import { describe, expect, it } from "vitest";

import { FlagTargetingFromJSON, FlagTargetingToJSON } from "../src";

const effectiveRules = [
  { filter: { type: "constant", value: true } },
  {
    filter: {
      type: "context",
      field: "company.plan",
      operator: "ANY_OF",
      values: ["enterprise"],
    },
  },
  {
    filter: {
      type: "rolloutPercentage",
      key: "new-checkout",
      partialRolloutAttribute: "company.id",
      partialRolloutThreshold: 50000,
    },
  },
  {
    filter: {
      type: "group",
      operator: "and",
      filters: [
        { type: "constant", value: true },
        {
          type: "negation",
          filter: {
            type: "context",
            field: "user.id",
            operator: "IS",
            values: ["blocked"],
          },
        },
      ],
    },
  },
];

const json = {
  flagKey: "new-checkout",
  version: 3,
  targetingMode: "some",
  effectiveRules,
  updatedAt: "2026-12-01T00:00:00.000Z",
  specificTargets: {},
};

describe("effective rules", () => {
  it("parses every filter variant, including nested groups and negations", () => {
    const targeting = FlagTargetingFromJSON(json);
    expect(targeting.effectiveRules).toEqual(effectiveRules);
    expect(targeting.updatedAt).toEqual(new Date(json.updatedAt));
  });

  it("serializes filters back to the same JSON", () => {
    expect(FlagTargetingToJSON(FlagTargetingFromJSON(json))).toEqual(json);
  });
});
