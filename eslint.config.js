import js from "@eslint/js";
import globals from "globals";

export default [
  {
    ignores: ["builds/", "node_modules/", "dist/", "test-results/", "playwright-report/", ".archive/", "coverage/"],
  },
  js.configs.recommended,
  {
    files: ["src/**/*.mjs"],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "module",
      globals: { ...globals.browser, ...globals.webextensions },
    },
    rules: {
      "no-console": "error",
      "no-debugger": "error",
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-restricted-properties": [
        "error",
        { property: "innerHTML", message: "Use textContent / DOM nodes." },
        { property: "outerHTML", message: "Use textContent / DOM nodes." },
        { property: "insertAdjacentHTML", message: "Use DOM nodes." },
      ],
      eqeqeq: "error",
      "prefer-const": "error",
    },
  },
  {
    files: ["scripts/**/*.mjs", "tests/**/*.mjs", "*.config.{js,mjs}", "eslint.config.js"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      globals: { ...globals.node },
    },
  },
  {
    // Playwright fixtures need `{}` destructuring; page.evaluate bodies run in the extension page.
    files: ["tests/e2e/**/*.mjs"],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser, ...globals.webextensions },
    },
    rules: { "no-empty-pattern": "off" },
  },
  {
    files: ["playwright.silent.cjs"],
    languageOptions: { sourceType: "commonjs", globals: { ...globals.node, ...globals.browser } },
  },
];
