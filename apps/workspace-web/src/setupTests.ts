import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

// Vitest globals are off, so Testing Library's automatic cleanup is not registered.
afterEach(cleanup);

// This repo marks elements with `data-test-id`, not Testing Library's default `data-testid`.
configure({ testIdAttribute: "data-test-id" });

// jsdom has no layout engine; ProseMirror asks for geometry when it handles clicks and selections.
const emptyRect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) };
const emptyRects = Object.assign([], { item: () => null });
Range.prototype.getBoundingClientRect = () => emptyRect;
Range.prototype.getClientRects = () => emptyRects as unknown as DOMRectList;
Element.prototype.getClientRects = () => emptyRects as unknown as DOMRectList;
document.elementFromPoint = () => null;
