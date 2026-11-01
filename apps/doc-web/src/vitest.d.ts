import type { TestingLibraryMatchers } from "@testing-library/jest-dom/matchers";

// jest-dom's own augmentation targets the hoisted vitest copy; pnpm gives this app a different one.
declare module "vitest" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type, @typescript-eslint/no-explicit-any
  interface Assertion<T = any> extends TestingLibraryMatchers<unknown, T> {}
}
