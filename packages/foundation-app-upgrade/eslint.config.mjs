import tseslint from "../../apps/mobile/node_modules/typescript-eslint/dist/index.js";
import hooks from "../../apps/mobile/node_modules/eslint-plugin-react-hooks/index.js";
export default tseslint.config(
  { ignores: ["*.cjs", "*.test.ts"] },
  ...tseslint.configs.strictTypeChecked,
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: {
        project: "./tsconfig.react.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "react-hooks": hooks },
    rules: {
      ...hooks.configs.recommended.rules,
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
);
