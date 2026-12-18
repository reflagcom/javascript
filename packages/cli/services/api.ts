import { Api } from "@reflag/management-sdk";

import { configStore } from "../stores/config.js";
import { authFetch } from "../utils/auth.js";

let api: Api | undefined;
let apiBasePath: string | undefined;

/**
 * Management API client for the configured API URL.
 *
 * Requests go through `authFetch`, so they share the CLI's credential
 * handling: API keys, token refresh, and one retry after a 401.
 */
export function getApi(): Api {
  const basePath = configStore.getConfig("apiUrl");
  if (!api || apiBasePath !== basePath) {
    api = new Api({
      basePath,
      fetchApi: (input, init) => authFetch(input as string | URL, init),
    });
    apiBasePath = basePath;
  }
  return api;
}
