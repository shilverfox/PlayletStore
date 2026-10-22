import tseslint from "../../apps/mobile/node_modules/typescript-eslint/dist/index.js";
import hooks from "../../apps/mobile/node_modules/eslint-plugin-react-hooks/index.js";
export default tseslint.config(...tseslint.configs.strictTypeChecked, {
  files: ["**/*.{ts,tsx}"],
  languageOptions: {
    parserOptions: {
      project: "./tsconfig.json",
      tsconfigRootDir: import.meta.dirname,
    },
  },
  plugins: { "react-hooks": hooks },
  rules: { ...hooks.configs.recommended.rules },
});
