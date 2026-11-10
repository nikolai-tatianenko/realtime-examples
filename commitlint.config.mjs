// Conventional commits: type(scope): subject. `pnpm commit` asks for each part (cz-git reads the prompt below).
const projects = [
  "chat-server",
  "chat-web",
  "doc-server",
  "doc-web",
  "hub",
  "table-server",
  "table-web",
  "workspace-web",
  "collab-editor",
  "protocol",
  "whiteboard",
  "dev-dashboard",
];
const repo = ["dev", "nx", "e2e", "ci", "deps", "docs", "readme", "qa", "adr", "hooks", "release", "coverage"];

export default {
  extends: ["@commitlint/config-conventional"],
  rules: {
    // A scope outside the list is a warning, not an error: a new package should not block a commit.
    "scope-enum": [1, "always", [...projects, ...repo]],
  },
  prompt: {
    scopes: [...projects, ...repo],
    allowCustomScopes: true,
    allowEmptyScopes: true,
    enableMultipleScopes: true,
    scopeEnumSeparator: ",",
    skipQuestions: ["footerPrefix", "footer"],
  },
};
