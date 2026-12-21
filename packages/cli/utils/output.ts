import ora from "ora";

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

/**
 * Run a step with a spinner (on stderr, hidden in `--json` mode) and exit
 * with a tagged error on failure.
 */
export async function step<T>(
  tag: string,
  text: string,
  fn: () => Promise<T>,
  done?: string | ((result: T) => string),
): Promise<T> {
  const spinner = ora({ text, isSilent: jsonOutput }).start();
  try {
    const result = await fn();
    const message = typeof done === "function" ? done(result) : done;
    if (message) spinner.succeed(message);
    else spinner.stop();
    return result;
  } catch (error) {
    spinner.fail();
    handleError(error, tag);
  }
}
