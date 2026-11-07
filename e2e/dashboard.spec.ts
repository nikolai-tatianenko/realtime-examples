import { createWorkspace, expect, openDashboard, openUser, test, uniqueName } from "./support/users";

test("a created workspace appears on the dashboard of a second user without a reload", async ({ browser }) => {
  const alice = await openDashboard(browser, "Alice");
  const bob = await openDashboard(browser, "Bob");
  const name = uniqueName("Launch plan");

  await alice.page.getByTestId("workspace-name").fill(name);
  await alice.page.getByTestId("workspace-create").click();

  const row = (page: typeof alice.page) => page.getByTestId("workspace-row").filter({ hasText: name });
  await expect(row(alice.page)).toBeVisible();
  // Bob never reloads: the list refreshes itself.
  await expect(row(bob.page)).toBeVisible();
  await expect(row(bob.page)).toContainText("Nobody here");
});

test("presence on the dashboard changes as users join and leave", async ({ browser }) => {
  const workspace = await createWorkspace("Presence check");
  const watcher = await openDashboard(browser, "Watcher");
  const row = watcher.page.getByTestId(`workspace-open-${workspace.id}`);
  await expect(row).toContainText("Nobody here");

  const alice = await openUser(browser, "Alice", workspace.id);
  await expect(row).toContainText("1 person online");

  const bob = await openUser(browser, "Bob", workspace.id);
  await expect(row).toContainText("2 people online");

  await bob.context.close();
  await expect(row).toContainText("1 person online");

  await alice.context.close();
  await expect(row).toContainText("Nobody here");
});
