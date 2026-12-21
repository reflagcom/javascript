import ora, { type Ora } from "ora";

import { handleError } from "./errors.js";

let jsonOutput = false;

export function setJsonOutput(enabled: boolean) {
  jsonOutput = enabled;
}

export function isJsonOutput() {
  return jsonOutput;
}

/**
 * Print command results: machine-readable JSON with `--json`, otherwise a
 * table (or a custom renderer). Results go to stdout; status goes to stderr.
 */
export function printResult<T>(
  data: T,
  render?: (data: T) => void | Record<string, unknown>[],
) {
  if (jsonOutput) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  const rows = render?.(data);
  if (rows) {
    if (rows.length) console.table(rows);
    else console.error("No results.");
  }
}

/** Human-readable status line, kept off stdout so `--json` output stays parseable. */
export function info(message: string) {
  console.error(message);
}

let activeSpinner: Ora | undefined;

/**
 * Start a spinner (on stderr, hidden in `--json` mode) that `withoutSpinner`
 * pauses while signing in. Use this instead of calling `ora` directly
 * around anything that may need a login.
 */
export function startSpinner(text: string): Ora {
  const spinner = ora({ text, isSilent: jsonOutput }).start();
  activeSpinner = spinner;
  return spinner;
}

/**
 * Run `fn` with any running spinner stopped, so an interactive prompt (such
 * as signing in) has the terminal's input and output to itself.
 */
export async function withoutSpinner<T>(fn: () => Promise<T>): Promise<T> {
  const spinner = activeSpinner?.isSpinning ? activeSpinner : undefined;
  spinner?.stop();
  try {
    return await fn();
  } finally {
    spinner?.start();
  }
}

/**
 * Run a step with a spinner and exit with a tagged error on failure.
 */
export async function step<T>(
  tag: string,
  text: string,
  fn: () => Promise<T>,
  done?: string | ((result: T) => string),
): Promise<T> {
  const spinner = startSpinner(text);
  try {
    const result = await fn();
    const message = typeof done === "function" ? done(result) : done;
    if (message) spinner.succeed(message);
    else spinner.stop();
    return result;
  } catch (error) {
    spinner.fail();
    return handleError(error, tag);
  } finally {
    if (activeSpinner === spinner) activeSpinner = undefined;
  }
}
