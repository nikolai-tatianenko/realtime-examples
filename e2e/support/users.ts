import { test as base, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

/** URLs of the stack started by the global setup. */
export const stackUrls = () => {
  const { E2E_API_URL, E2E_WEB_URL } = process.env;
  if (!E2E_API_URL || !E2E_WEB_URL) throw new Error("The e2e stack is not running; start the suite with `pnpm e2e`.");
  return { apiUrl: E2E_API_URL, webUrl: E2E_WEB_URL };
};

/** What the console guard saw in the current test. One test runs at a time in a worker, so module state is enough. */
const guard = {
  errors: [] as string[],
  allowed: [] as Array<{ pattern: RegExp; reason: string; url?: RegExp }>,
  /** Allowed errors that did appear; they are listed on the test as annotations, never dropped silently. */
  allowedSeen: [] as string[],
  contexts: [] as BrowserContext[],
};

function watch(page: Page, label: string) {
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    const source = message.location().url;
    const allowance = guard.allowed.find((a) => a.pattern.test(text) && (!a.url || a.url.test(source)));
    if (allowance) {
      guard.allowedSeen.push(`[${label}] ${text} (allowed: ${allowance.reason})`);
      return;
    }
    guard.errors.push(`[${label}] console.error: ${text}`);
  });
  page.on("pageerror", (error) => guard.errors.push(`[${label}] uncaught: ${error.message}`));
}

/**
 * Lets the current test expect one kind of console error, with the reason written next to it; `url`, when given, must
 * also match the message's source (for a failed request, the URL of that request). Nothing is allowed by
 * default: every other `console.error` or uncaught exception fails the test.
 */
export function allowConsoleError(pattern: RegExp, reason: string, { url }: { url?: RegExp } = {}) {
  if (!reason.trim()) throw new Error("An allowed console error needs a reason.");
  guard.allowed.push({ pattern, reason, url });
}

/** A fresh browser context (one user) whose pages are watched by the console guard and closed after the test. */
export async function newUserContext(browser: Browser, label: string): Promise<BrowserContext> {
  const context = await browser.newContext();
  guard.contexts.push(context);
  context.on("page", (page) => watch(page, label));
  return context;
}

/**
 * The test function every spec uses. Its automatic fixture fails the test on any `console.error` or uncaught exception
 * in any page the test opened, and closes the contexts the test opened.
 */
export const test = base.extend<{ consoleGuard: void }>({
  consoleGuard: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires the destructuring pattern for fixtures.
    async ({}, use, testInfo) => {
      guard.errors = [];
      guard.allowed = [];
      guard.allowedSeen = [];
      guard.contexts = [];
      await use();
      const seen = [...guard.errors];
      for (const description of new Set(guard.allowedSeen)) {
        testInfo.annotations.push({ type: "allowed console error", description });
      }
      await Promise.all(guard.contexts.splice(0).map((c) => c.close().catch(() => {})));
      expect(seen, "console errors in the pages of this test").toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

let counter = 0;
/** A workspace name no other test in this run uses, so tests never share a room. */
export function uniqueName(label: string): string {
  counter += 1;
  return `${label} ${test.info().workerIndex}x${counter}`;
}

/** Creates a workspace through the HTTP API, the way the dashboard does. */
export async function createWorkspace(label: string): Promise<{ id: string; name: string }> {
  const res = await fetch(`${stackUrls().apiUrl}/rooms`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: uniqueName(label) }),
  });
  expect(res.status, "workspace created").toBe(201);
  return (await res.json()) as { id: string; name: string };
}

/** One user on the dashboard, in a context of their own. */
export async function openDashboard(browser: Browser, label: string): Promise<{ page: Page; context: BrowserContext }> {
  const context = await newUserContext(browser, label);
  const page = await context.newPage();
  await page.goto(stackUrls().webUrl);
  await expect(page.getByRole("heading", { name: "Workspaces" })).toBeVisible();
  return { page, context };
}

/**
 * One user in a workspace: a separate browser context, their name typed into the "Your name" field, and the page
 * connected to the sync server with the board on screen.
 */
export async function openUser(
  browser: Browser,
  name: string,
  workspaceId: string,
): Promise<{ page: Page; context: BrowserContext }> {
  const context = await newUserContext(browser, name);
  const page = await context.newPage();
  await page.goto(`${stackUrls().webUrl}/w/${workspaceId}`);
  const nameField = page.getByTestId("workspace-username");
  await expect(nameField).toBeEnabled();
  await nameField.fill(name);
  await expect(page.getByTestId("workspace-status")).toHaveAttribute("data-status", "connected");
  await expect(page.getByTestId("board-surface")).toBeVisible();
  return { page, context };
}

type ProviderHandle = { __workspace?: { provider: { connect(): void; disconnect(): void } } };

/**
 * Cuts this user's connection to the sync server (through the provider exposed by the E2E build) and waits until the
 * page says it is offline. Edits made now stay local, which makes "two people did this at the same moment"
 * deterministic: neither side can see the other's change or lock until {@link reconnect}.
 */
export async function disconnect(page: Page) {
  await page.evaluate(() => (window as unknown as ProviderHandle).__workspace!.provider.disconnect());
  await expect(page.getByTestId("workspace-status")).toHaveAttribute("data-status", "disconnected");
}

/** Reconnects a user cut off by {@link disconnect} and waits until the page says it is connected again. */
export async function reconnect(page: Page) {
  await page.evaluate(() => (window as unknown as ProviderHandle).__workspace!.provider.connect());
  await expect(page.getByTestId("workspace-status")).toHaveAttribute("data-status", "connected");
}
