import {
  addNote,
  centre,
  clickAt,
  drag,
  drawShape,
  openNote,
  pickTool,
  readShape,
  readShapes,
  selectAt,
} from "./support/board";
import { allowConsoleError, createWorkspace, expect, newUserContext, openUser, stackUrls, test } from "./support/users";

test("a stroke drawn by one user appears for the other", async ({ browser }) => {
  const workspace = await createWorkspace("Sketch");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);

  const id = await drawShape(alice.page, "pen", { x: 200, y: 200 }, { x: 600, y: 420 });

  const stroke = (page: typeof alice.page) => page.getByTestId(`shape-${id}`);
  await expect(stroke(bob.page)).toBeVisible();
  await expect(bob.page.getByTestId("board-count")).toHaveText("1 shape");
  expect(await stroke(bob.page).evaluate((el) => el.tagName)).toBe("polyline");
  expect(await stroke(bob.page).getAttribute("points")).toBe(await stroke(alice.page).getAttribute("points"));
  expect(await stroke(bob.page).getAttribute("stroke")).toBe(await stroke(alice.page).getAttribute("stroke"));
});

test("zooming and panning move only your own view: a shape drawn afterwards lands at the right world position", async ({
  browser,
}) => {
  const workspace = await createWorkspace("Camera");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const surface = alice.page.getByTestId("board-surface");
  const zoom = alice.page.getByTestId("zoom-level");

  const fitted = await zoom.innerText();
  await alice.page.getByTestId("zoom-in").click();
  await expect(zoom).not.toHaveText(fitted);
  const box = (await surface.boundingBox())!;
  await alice.page.mouse.move(box.x + 100, box.y + 100);
  await alice.page.mouse.wheel(0, 120); // pans the view, does not zoom
  await expect(bob.page.getByTestId("zoom-level")).toHaveText(fitted); // Bob's view did not move

  // Draw by screen pixels: the stored shape is in world units, so its size is the pixel size divided by the zoom.
  const before = new Set((await readShapes(alice.page)).map((x) => x.id));
  await pickTool(alice.page, "rect");
  await alice.page.mouse.move(box.x + 200, box.y + 200);
  await alice.page.mouse.down();
  await alice.page.mouse.move(box.x + 400, box.y + 320, { steps: 6 });
  await alice.page.mouse.up();
  await expect.poll(async () => (await readShapes(alice.page)).length - before.size).toBe(1);
  const rect = (await readShapes(alice.page)).find((x) => !before.has(x.id))!;
  const scale = parseInt(await zoom.innerText(), 10) / 100;
  // the label is rounded to a whole percent, so allow a few world units
  expect(rect.w).toBeCloseTo(200 / scale, -1);
  expect(rect.h).toBeCloseTo(120 / scale, -1);
  await expect(bob.page.getByTestId(`shape-${rect.id}`)).toBeVisible();

  await alice.page.getByTestId("reset-view").click();
  await expect(zoom).toHaveText(fitted);
});

test("presence shows the other person's pointer with their tool, and the shape they have selected", async ({
  browser,
}) => {
  const workspace = await createWorkspace("Presence");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const id = await drawShape(alice.page, "rect", { x: 300, y: 300 }, { x: 600, y: 500 });
  await expect(bob.page.getByTestId(`shape-${id}`)).toBeVisible();

  await selectAt(bob.page, { x: 450, y: 400 });
  await expect(alice.page.getByTestId("peer-selection")).toContainText("Bob");

  await pickTool(bob.page, "pen");
  await bob.page.mouse.move(100, 100); // any move publishes the pointer
  await drag(bob.page, { x: 900, y: 300 }, { x: 950, y: 320 }, { release: false });
  await expect(alice.page.locator('[data-test-id^="pointer-"]')).toContainText("Bob · Pen");
  await bob.page.mouse.up();
});

test("a rectangle, ellipse, arrow and note can be created and edited", async ({ browser }) => {
  const workspace = await createWorkspace("All shapes");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);

  const rect = await drawShape(alice.page, "rect", { x: 100, y: 100 }, { x: 300, y: 220 });
  const ellipse = await drawShape(alice.page, "ellipse", { x: 400, y: 100 }, { x: 600, y: 240 });
  const arrow = await drawShape(alice.page, "arrow", { x: 700, y: 120 }, { x: 900, y: 260 });
  const note = await addNote(alice.page, { x: 1000, y: 100 }, "Ship on Friday");

  await expect(bob.page.getByTestId("board-count")).toHaveText("4 shapes");
  await expect(bob.page.getByTestId(`shape-${rect}`)).toHaveJSProperty("tagName", "rect");
  await expect(bob.page.getByTestId(`shape-${ellipse}`)).toHaveJSProperty("tagName", "ellipse");
  await expect(bob.page.getByTestId(`shape-${arrow}`).locator("line")).toHaveCount(1);
  await expect(bob.page.getByTestId(`shape-${note}`)).toContainText("Ship on Friday");

  // Edit each one from the other window: recolour, move by drag, nudge by keyboard, and retype the note.
  await selectAt(bob.page, { x: 200, y: 160 });
  await bob.page.getByTestId("color-menu").click(); // the colours open from the Color button
  await bob.page.getByTestId("color-149142").click();
  await expect(alice.page.getByTestId(`shape-${rect}`)).toHaveAttribute("stroke", "#149142");

  const ellipseBefore = (await readShape(bob.page, ellipse))!;
  await pickTool(bob.page, "select");
  await drag(bob.page, centre(ellipseBefore), { x: centre(ellipseBefore).x + 100, y: centre(ellipseBefore).y + 300 });
  await expect.poll(async () => (await readShape(alice.page, ellipse))?.y).toBeCloseTo(ellipseBefore.y + 300, 0);

  const arrowBefore = (await readShape(bob.page, arrow))!;
  await selectAt(bob.page, centre(arrowBefore));
  await bob.page.getByTestId("board-surface").focus();
  await bob.page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await readShape(alice.page, arrow))?.x).toBe(arrowBefore.x + 10);

  const field = await openNote(bob.page, (await readShape(bob.page, note))!);
  await field.pressSequentially(", not Monday");
  await expect(alice.page.getByTestId(`shape-${note}`)).toContainText("Ship on Friday, not Monday");
});

test("a line, a diamond and free text appear for the other user, and so do stroke width and fill", async ({
  browser,
}) => {
  const workspace = await createWorkspace("New shapes");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);

  const line = await drawShape(alice.page, "line", { x: 600, y: 200 }, { x: 300, y: 400 });
  const diamond = await drawShape(alice.page, "diamond", { x: 800, y: 200 }, { x: 1000, y: 400 });
  expect(await readShape(bob.page, line)).toMatchObject({ type: "line", x: 600, y: 200, w: -300, h: 200 });
  await expect(bob.page.getByTestId(`shape-${line}`)).toBeVisible();
  await expect(bob.page.getByTestId(`shape-${diamond}`)).toBeVisible();

  // Free text: placed by a click, typed in place, sized to its words.
  const before = new Set((await readShapes(alice.page)).map((s) => s.id));
  await pickTool(alice.page, "text");
  await clickAt(alice.page, { x: 300, y: 600 });
  let text = "";
  await expect
    .poll(async () => {
      text = (await readShapes(alice.page)).find((s) => !before.has(s.id))?.id ?? "";
      return text;
    })
    .not.toBe("");
  const field = alice.page.getByTestId(`note-text-${text}`);
  await expect(field).toBeFocused();
  await field.pressSequentially("Ship it");
  await pickTool(alice.page, "select");
  await expect(bob.page.getByTestId(`shape-${text}`)).toHaveText("Ship it");

  // Stroke width and fill are per-property writes on the selected shape.
  await selectAt(alice.page, { x: 900, y: 300 });
  await alice.page.getByTestId("stroke-width-1").click();
  await alice.page.getByTestId("fill-solid").click();
  await expect(bob.page.getByTestId(`shape-${diamond}`)).toHaveAttribute("stroke-width", "1");
  await expect(bob.page.getByTestId(`shape-${diamond}`)).toHaveAttribute("fill-opacity", "0.2");

  // With nothing selected (so no handles in the way), a click inside the diamond's box but outside the diamond
  // reaches empty space and selects nothing.
  await clickAt(alice.page, { x: 1400, y: 900 });
  await expect(alice.page.getByTestId("shape-toolbar")).toHaveCount(0);
  await clickAt(alice.page, { x: 815, y: 215 });
  await expect(alice.page.getByTestId("selection-status")).toHaveText("");
  await expect(alice.page.getByTestId("shape-toolbar")).toHaveCount(0);
});

test("text typed into the same note by two users at once merges and is equal on both screens", async ({ browser }) => {
  const workspace = await createWorkspace("One note");
  const alice = await openUser(browser, "Alice", workspace.id);
  const bob = await openUser(browser, "Bob", workspace.id);
  const note = await addNote(alice.page, { x: 300, y: 300 }, "Plan: ");
  await expect(bob.page.getByTestId(`shape-${note}`)).toContainText("Plan:");

  // Both open the note for editing.
  const shape = (await readShape(alice.page, note))!;
  for (const page of [alice.page, bob.page]) await openNote(page, shape);

  const aliceText = "alice types this";
  const bobText = "BOB TYPES THAT";
  await Promise.all([
    alice.page.getByTestId(`note-text-${note}`).pressSequentially(aliceText, { delay: 20 }),
    bob.page.getByTestId(`note-text-${note}`).pressSequentially(bobText, { delay: 20 }),
  ]);

  const text = async (page: typeof alice.page) => (await readShape(page, note))?.text ?? "";
  await expect.poll(async () => (await text(alice.page)) === (await text(bob.page))).toBe(true);
  const merged = await text(alice.page);
  // Nothing typed is lost, and each person's characters keep their order.
  expect(merged.length).toBe("Plan: ".length + aliceText.length + bobText.length);
  const subsequence = (needle: string, hay: string) => {
    let i = 0;
    for (const ch of hay) if (ch === needle[i]) i++;
    return i === needle.length;
  };
  expect(merged.startsWith("Plan: ")).toBe(true);
  expect(subsequence(aliceText, merged)).toBe(true);
  expect(subsequence(bobText, merged)).toBe(true);
  // Both screens show it.
  for (const page of [alice.page, bob.page]) {
    await expect(page.getByTestId(`note-text-${note}`)).toHaveValue(merged);
  }
});

test("an unknown workspace id shows the does-not-exist page and creates nothing", async ({ browser }) => {
  const id = "nobody-made-this-one";
  // The page asks GET /rooms/<id>; the server's 404 is the answer the page needs, and Chromium logs every 4xx/5xx
  // response as a console error. That one line is expected here and nowhere else.
  allowConsoleError(/the server responded with a status of 404/, "GET /rooms/<unknown id> answers 404 by design", {
    url: new RegExp(`/rooms/${id}$`),
  });
  const context = await newUserContext(browser, "Visitor");
  const page = await context.newPage();
  const sockets: string[] = [];
  page.on("websocket", (ws) => sockets.push(ws.url()));

  await page.goto(`${stackUrls().webUrl}/w/${id}`);

  await expect(page.getByTestId("workspace-not-found")).toBeVisible();
  await expect(page.getByRole("heading", { name: "This workspace does not exist" })).toBeVisible();
  await expect(page.getByTestId("workspace-create-missing")).toBeVisible();
  expect(sockets, "no socket is opened for an unknown room").toEqual([]);
  const rooms = (await (await fetch(`${stackUrls().apiUrl}/rooms`)).json()) as { rooms: Array<{ id: string }> };
  expect(rooms.rooms.map((r) => r.id)).not.toContain(id);
});
