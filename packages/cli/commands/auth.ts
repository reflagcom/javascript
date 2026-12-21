import chalk from "chalk";
import { Command } from "commander";

import { authStore } from "../stores/auth.js";
import { configStore } from "../stores/config.js";
import {
  canPromptLogin,
  LoginNeedsTerminalError,
  signIn,
} from "../utils/auth.js";
import { LEGACY_AUTH_FILE } from "../utils/constants.js";
import { handleError } from "../utils/errors.js";
import {
  canRefresh,
  isExpiring,
  isHeadlessSession,
  revokeCredentials,
} from "../utils/oauth.js";
import { info } from "../utils/output.js";

export const loginAction = async ({
  force,
  browser = true,
}: { force?: boolean; browser?: boolean } = {}) => {
  const { baseUrl, apiUrl } = configStore.getConfig();

  if (authStore.isUsingApiKey()) {
    handleError(
      "Login is not allowed while an API key is in use (--api-key or the REFLAG_API_KEY environment variable). Unset REFLAG_API_KEY and leave out --api-key, then run the same command again.",
      "Login",
    );
  }

  const stored = authStore.getCredentials(baseUrl);
  // A session that can refresh itself counts as signed in even when the
  // current access token has expired.
  if (stored && !force && (canRefresh(stored) || !isExpiring(stored))) {
    info(
      `Already logged in to ${chalk.cyan(baseUrl)}. Use --force to sign in again.`,
    );
    return;
  }

  // Without a terminal (or in CI) nobody can complete the sign-in or paste
  // the redirect address, so fail now instead of waiting for a timeout.
  if (!canPromptLogin()) {
    handleError(new LoginNeedsTerminalError(), "Login");
  }

  try {
    const credentials = await signIn(baseUrl, apiUrl, {
      paste: !browser || isHeadlessSession(),
    });
    await authStore.setCredentials(baseUrl, credentials);

    info(`Logged in to ${chalk.cyan(baseUrl)} successfully!`);
    if (!credentials.refreshToken) {
      info(
        chalk.yellow(
          "The server did not issue a refresh token, so you will need to log in again when this session expires.",
        ),
      );
    }
  } catch (error) {
    handleError(error, "Login");
  }
};

export const logoutAction = async () => {
  const baseUrl = configStore.getConfig("baseUrl");

  if (authStore.isUsingApiKey()) {
    handleError(
      "Logout is not allowed while an API key is in use (--api-key or the REFLAG_API_KEY environment variable). Unset REFLAG_API_KEY and leave out --api-key, then run the same command again.",
      "Logout",
    );
  }

  const stored = authStore.getCredentials(baseUrl);
  if (!stored) {
    info("Not logged in, nothing to do.");
    return;
  }

  try {
    const revoked = await revokeCredentials(stored);
    await authStore.setCredentials(baseUrl, null);
    info("Logged out successfully!");
    if (!revoked) {
      info(
        chalk.yellow(
          "Couldn't confirm that the server revoked your session. It stays valid until it expires or you end it in Reflag.",
        ),
      );
    }
    if (await authStore.hasLegacyLogin(baseUrl)) {
      info(
        chalk.yellow(
          `Reflag CLI 2.0 is still signed in through ${LEGACY_AUTH_FILE}. Run \`reflag logout\` with that version, or delete the file.`,
        ),
      );
    }
  } catch (error) {
    handleError(error, "Logout");
  }
};

export function registerAuthCommands(cli: Command) {
  cli
    .command("login")
    .description("Log in to Reflag in your browser.")
    .option("--force", "Sign in again even if already logged in.")
    .option(
      "--no-browser",
      "Don't open a browser: print the sign-in URL and paste back the address you're redirected to. Automatic over SSH and without a display.",
    )
    .action(loginAction);

  cli
    .command("logout")
    .description("Log out from Reflag.")
    .action(logoutAction);
}
