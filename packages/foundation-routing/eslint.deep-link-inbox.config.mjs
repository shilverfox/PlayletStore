import tseslint from "../../apps/mobile/node_modules/typescript-eslint/dist/index.js";

export default tseslint.config(
  // Node's test runner owns test registration promises; tests are separately
  // checked by strict tsconfig.tests.json. This config lints shipped SDK source.
  { ignores: ["*.test.ts"] },
  ...tseslint.configs.strictTypeChecked,
  {
    files: ["src/deep-link-inbox*.ts", "deep-link-inbox.test.ts"],
    languageOptions: {
      parserOptions: {
        project: "./tsconfig.tests.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
);
