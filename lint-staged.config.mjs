// Runs on `git commit` (husky pre-commit): fix what can be fixed in the staged files only.
export default {
  "*.{ts,tsx,mjs,js}": ["eslint --fix --no-warn-ignored", "prettier --write"],
  "*.{json,md,yml,yaml,css,html}": "prettier --write --ignore-unknown",
};
