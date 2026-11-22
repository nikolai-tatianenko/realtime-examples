import { createWorkspace, expect, openUser, test } from "./support/users";

test("following someone moves your view to theirs, and your own pan or zoom ends it", async ({ browser }) => {
  const workspace = await createWorkspace("Follow mode");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);

  // Nobody is offered until the other person's view has arrived.
  await expect(bob.page.getByTestId("follow-Alice")).toBeVisible();
  const before = await bob.page.getByTestId("zoom-level").innerText();

  await bob.page.getByTestId("follow-Alice").click();
  await expect(bob.page.getByTestId("follow-stop")).toContainText("Following Alice");

  // Alice zooms in; Bob's zoom label follows without Bob touching anything.
  await alice.page.getByTestId("zoom-in").click();
  await alice.page.getByTestId("zoom-in").click();
  const aliceZoom = await alice.page.getByTestId("zoom-level").innerText();
  expect(aliceZoom).not.toBe(before);
  await expect(bob.page.getByTestId("zoom-level")).toHaveText(aliceZoom);

  // Bob's own zoom ends the following, and Alice's next move no longer drags his view.
  await bob.page.getByTestId("zoom-out").click();
  await expect(bob.page.getByTestId("follow-Alice")).toBeVisible();
  const bobZoom = await bob.page.getByTestId("zoom-level").innerText();
  await alice.page.getByTestId("zoom-in").click();
  await expect(bob.page.getByTestId("zoom-level")).toHaveText(bobZoom);
});
