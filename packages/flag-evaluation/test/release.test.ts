import { resolve } from "node:path";

import { intersects, satisfies } from "semver";
import { describe, expect, it } from "vitest";

import * as legacy from "@reflag/flag-evaluation-v1";

import nodeSdk from "../../node-sdk/package.json";
import openfeature from "../../openfeature-node-provider/package.json";
import evaluator from "../package.json";

describe("v1/v2 release isolation", () => {
  it("resolves the legacy alias to the published package, not this workspace", () => {
    // Catches Yarn transparent workspace linking even before dist is rebuilt.
    expect(require.resolve("@reflag/flag-evaluation-v1/package.json")).not.toBe(
      resolve(__dirname, "../package.json"),
    );
    expect(typeof legacy.evaluateFlagRules).toBe("function");
  });

  it("moves the v2 Node SDK onto the collection evaluator", () => {
    expect(nodeSdk.dependencies["@reflag/flag-evaluation"]).toBe(
      evaluator.version,
    );
    expect(require.resolve("@reflag/flag-evaluation/package.json")).toBe(
      resolve(__dirname, "../package.json"),
    );
    expect(nodeSdk.dependencies).not.toHaveProperty(
      "@reflag/flag-evaluation-v1",
    );
  });

  it("moves the OpenFeature provider onto workspace Node SDK v2", () => {
    const range = openfeature.dependencies["@reflag/node-sdk"];
    expect(
      satisfies(nodeSdk.version, range),
      `${range} must include workspace Node SDK ${nodeSdk.version}`,
    ).toBe(true);
    expect(intersects(range, "^1.0.0"), `${range} must exclude v1`).toBe(false);
    expect(openfeature.dependencies).not.toHaveProperty("@reflag/node-sdk-v1");
    expect(
      require.resolve("@reflag/node-sdk/package.json", {
        paths: [resolve(__dirname, "../../openfeature-node-provider")],
      }),
    ).toBe(resolve(__dirname, "../../node-sdk/package.json"));
  });
});
