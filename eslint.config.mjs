import js from "@eslint/js";
import nx from "@nx/eslint-plugin";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/.remember/**",
      ".nx/**",
      "**/dist/**",
      "**/.next/**",
      "**/.next-e2e/**",
      "**/coverage/**",
      "**/next-env.d.ts",
      "**/node_modules/**",
      "e2e/.output/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,mjs}"],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { "react-hooks": reactHooks },
    rules: { ...reactHooks.configs.recommended.rules },
  },
  {
    // Project tags live in each package.json under "nx". Apps and servers use libraries only; a library never
    // reaches into an app; each demo uses its own scope plus the shared packages. tools/dev-dashboard is left out: it
    // is the Nx face of the root dev scripts and imports them by path on purpose.
    files: ["{apps,packages}/**/*.{ts,tsx,mjs}"],
    plugins: { "@nx": nx },
    rules: {
      "@nx/enforce-module-boundaries": [
        "error",
        {
          enforceBuildableLibDependency: false,
          depConstraints: [
            { sourceTag: "type:app", onlyDependOnLibsWithTags: ["type:lib"] },
            { sourceTag: "type:server", onlyDependOnLibsWithTags: ["type:lib"] },
            { sourceTag: "type:lib", onlyDependOnLibsWithTags: ["type:lib"] },
            { sourceTag: "scope:chat", onlyDependOnLibsWithTags: ["scope:chat", "scope:shared"] },
            { sourceTag: "scope:doc", onlyDependOnLibsWithTags: ["scope:doc", "scope:shared"] },
            { sourceTag: "scope:table", onlyDependOnLibsWithTags: ["scope:table", "scope:shared"] },
            { sourceTag: "scope:workspace", onlyDependOnLibsWithTags: ["scope:workspace", "scope:shared"] },
            { sourceTag: "scope:hub", onlyDependOnLibsWithTags: ["scope:shared"] },
            { sourceTag: "scope:shared", onlyDependOnLibsWithTags: ["scope:shared"] },
          ],
        },
      ],
    },
  },
);
