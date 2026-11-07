import type { Page } from "@playwright/test";
import { createWorkspace, expect, openUser, test } from "./support/users";

const editor = (page: Page) => page.getByTestId("workspace-editor");

/** The document text as the user reads it, without the name labels of other people's carets. */
const docText = (page: Page) =>
  editor(page).evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(".collaboration-carets__caret").forEach((caret) => caret.remove());
    return [...copy.querySelectorAll("p")].map((p) => p.textContent ?? "").join("\n");
  });

test("text typed by two users at the same time converges", async ({ browser }) => {
  const workspace = await createWorkspace("Shared notes");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const aliceText = "Alice writes the agenda.";
  const bobText = "Bob adds the budget.";

  await editor(alice.page).click();
  await editor(bob.page).click();
  await Promise.all([
    alice.page.keyboard.type(aliceText, { delay: 15 }),
    bob.page.keyboard.type(bobText, { delay: 15 }),
  ]);

  await expect.poll(async () => (await docText(alice.page)) === (await docText(bob.page))).toBe(true);
  const text = await docText(alice.page);
  expect(text).toContain(aliceText);
  expect(text).toContain(bobText);
});

test("a late joiner sees the existing text", async ({ browser }) => {
  const workspace = await createWorkspace("Late joiner");
  const alice = await openUser(browser, "Alice", workspace.id);
  await editor(alice.page).click();
  await alice.page.keyboard.type("Written before Bob arrived.");
  await alice.page.keyboard.press("Enter");
  await alice.page.keyboard.type("Second line.");

  const bob = await openUser(browser, "Bob", workspace.id);

  await expect(editor(bob.page)).toContainText("Written before Bob arrived.");
  await expect(editor(bob.page)).toContainText("Second line.");
  expect(await docText(bob.page)).toBe(await docText(alice.page));
});
