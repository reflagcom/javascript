import { createRequire } from "node:module";
import { resolve } from "node:path";

import { intersects, satisfies } from "semver";
import { describe, expect, test } from "vitest";

import openfeature from "../../openfeature-browser-provider/package.json";
import native from "../../react-native-sdk/package.json";
import bootstrap from "../../react-sdk/dev/nextjs-bootstrap-demo/package.json";
import react from "../../react-sdk/package.json";
import vue from "../../vue-sdk/package.json";
import browser from "../package.json";

const nativeRequire = createRequire(
  resolve(__dirname, "../../react-native-sdk/package.json"),
);
const openfeatureRequire = createRequire(
  resolve(__dirname, "../../openfeature-browser-provider/package.json"),
);
const bootstrapRequire = createRequire(
  resolve(__dirname, "../../react-sdk/dev/nextjs-bootstrap-demo/package.json"),
);

function expectV2Range(range: string, version: string) {
  expect(version).toMatch(/^2\.\d+\.\d+(?:-next\.\d+)?$/);
  expect(satisfies(version, range), `${range} must include ${version}`).toBe(
    true,
  );
  expect(intersects(range, "^1.0.0"), `${range} must exclude v1`).toBe(false);
}

describe("framework v1/v2 release isolation", () => {
  test("uses workspace v2 for React, Vue and React Native", () => {
    expectV2Range(react.dependencies["@reflag/browser-sdk"], browser.version);
    expectV2Range(vue.dependencies["@reflag/browser-sdk"], browser.version);
    expect(native.version).toMatch(/^2\.\d+\.\d+(?:-next\.\d+)?$/);
    expectV2Range(native.dependencies["@reflag/react-sdk"], react.version);
    expect(nativeRequire.resolve("@reflag/react-sdk")).toBe(
      resolve(__dirname, "../../react-sdk/dist/reflag-react-sdk.umd.js"),
    );
  });

  test("uses matching workspace Node v2 for the React bootstrap demo", () => {
    expect(bootstrap.dependencies["@reflag/node-sdk"]).toBe("workspace:^");
    expect(bootstrap.dependencies).not.toHaveProperty("@reflag/node-sdk-v1");
    expect(bootstrapRequire.resolve("@reflag/node-sdk")).toBe(
      resolve(__dirname, "../../node-sdk/dist/src/index.js"),
    );
  });

  test("uses workspace v2 for the OpenFeature Browser provider", () => {
    expectV2Range(
      openfeature.dependencies["@reflag/browser-sdk"],
      browser.version,
    );
    expect(openfeatureRequire.resolve("@reflag/browser-sdk")).toBe(
      resolve(__dirname, "../dist/reflag-browser-sdk.umd.js"),
    );
  });
});
