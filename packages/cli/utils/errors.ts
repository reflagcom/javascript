import { ExitPromptError } from "@inquirer/core";
import { ErrorObject } from "ajv";
import chalk from "chalk";

import type { ReflagApiError } from "@reflag/management-sdk";

export class MissingAppIdError extends Error {
  constructor() {
    super(
      "App ID is required. Please provide it with --appId or in the config file. Use `reflag apps list` to see available apps.",
    );
    this.name = "MissingAppIdError";
  }
}

export class MissingEnvIdError extends Error {
  constructor() {
    super("Environment ID is required.");
    this.name = "MissingEnvIdError";
  }
}

export class ConfigValidationError extends Error {
  constructor(errors?: ErrorObject[] | null) {
    const messages = errors
      ?.map((e) => {
        const path = e.instancePath || "config";
        const value = e.params?.allowedValues
          ? `: ${e.params.allowedValues.join(", ")}`
          : "";
        return `${path}: ${e.message}${value}`;
      })
      .join("\n");
    super(messages);
    this.name = "ConfigValidationError";
  }
}

type ResponseErrorData = {
  error?: {
    message?: string;
    code?: string;
  };
  validationErrors?: { path: string[]; message: string }[];
};

export class ResponseError extends Error {
  public readonly data: ResponseErrorData;

  constructor(response: ResponseErrorData) {
    super(response.error?.message ?? response.error?.code);
    this.data = response;
    this.name = "ResponseError";
  }
}

// Matched by name rather than instanceof so this module (and its tests) don't
// load the SDK at runtime, and duplicate SDK copies still match.
function isReflagApiError(error: unknown): error is ReflagApiError {
  return error instanceof Error && error.name === "ReflagApiError";
}

function printValidationErrors(data: unknown) {
  const validationErrors = (data as ResponseErrorData | undefined)
    ?.validationErrors;
  if (!Array.isArray(validationErrors)) return;
  console.error(
    validationErrors
      .map(({ path, message }) => `  ${path.join(".") || "(body)"}: ${message}`)
      .join("\n"),
  );
}

export function handleError(error: unknown, tag: string): never {
  tag = chalk.bold(`\n[${tag}] error:`);

  // The management SDK wraps failures from its fetch (connection errors,
  // rejected credentials) in a generic FetchError; report the cause.
  if (
    error instanceof Error &&
    error.name === "FetchError" &&
    error.cause instanceof Error
  ) {
    error = error.cause;
  }

  if (error instanceof ExitPromptError) {
    process.exit(0);
  } else if (error instanceof ResponseError) {
    console.error(
      chalk.red(tag, error.data.error?.message ?? error.data.error?.code),
    );
    printValidationErrors(error.data);
  } else if (isReflagApiError(error)) {
    console.error(chalk.red(tag, error.message));
    printValidationErrors(error.details);
  } else if (error instanceof Error) {
    console.error(chalk.red(tag, error.message));

    if (error.cause) {
      console.error(error.cause);
    }
  } else if (typeof error === "string") {
    console.error(chalk.red(tag, error));
  } else {
    console.error(chalk.red(tag ?? "An unknown error occurred:", error));
  }

  process.exit(1);
}
