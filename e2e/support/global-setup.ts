import { startStack } from "./stack";

/**
 * Starts the stack once for the whole run. Workers are started after this and inherit `process.env`, which is how
 * they learn the URLs. The returned function is the teardown.
 */
export default async function globalSetup() {
  const stack = await startStack();
  process.env.E2E_API_URL = stack.apiUrl;
  process.env.E2E_SYNC_URL = stack.syncUrl;
  process.env.E2E_WEB_URL = stack.webUrl;
  return () => stack.stop();
}
