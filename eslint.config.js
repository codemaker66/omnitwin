import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

const NO_DOUBLE_CAST = {
  selector: "TSAsExpression[expression.type='TSAsExpression'][expression.typeAnnotation.type='TSUnknownKeyword']",
  message: "Do not use `as unknown as`; replace it with a typed helper, schema, or module augmentation.",
};

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/strict-boolean-expressions": "error",
      "@typescript-eslint/prefer-readonly": "error",
      "no-restricted-syntax": ["error", NO_DOUBLE_CAST],
      "no-console": "error",
      eqeqeq: ["error", "always"],
    },
  },
  {
    // The web app's own settings files. The project service looks only for files called tsconfig.json, and none holds them.
    files: ["packages/web/*.config.ts"],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: ["packages/web/tsconfig.config-files.json"],
      },
    },
  },
  {
    files: ["packages/web/src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{
          name: "lucide-react",
          importNames: ["Loader", "Loader2", "LoaderCircle", "LoaderPinwheel"],
          message: "Use shared/Activity.js for loading and working states; see .claude/conventions/loading-and-working-motion.md.",
        }],
      }],
    },
  },
  {
    files: ["packages/web/src/**/*.tsx"],
    // The one <img> left out stands in a file whose every change runs the graphics card's check (.github/gpu/README.md).
    // It changes with the next one there.
    ignores: ["packages/web/src/twin/**", "**/__tests__/**"],
    rules: {
      "no-restricted-syntax": ["error", NO_DOUBLE_CAST, {
        selector: "JSXOpeningElement[name.name=/^(img|picture)$/]",
        message: "Use shared/SiteImage.js for every picture (its `sources` for a <picture>): Safari and Firefox fetch one that React makes more than once.",
      }],
    },
  },
  {
    // Tests of plain code. A test that draws a component (.test.tsx) is left out on purpose and keeps every rule, as the
    // components do: a line that passes here can fail there, and is then mended, not excused.
    files: ["**/__tests__/**/*.ts", "**/*.test.ts"],
    rules: {
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/no-unnecessary-condition": "off",
      "@typescript-eslint/no-deprecated": "off",
      "no-console": "off",
    },
  },
  {
    files: ["**/seed.ts"],
    rules: {
      "no-console": "off",
    },
  },
  {
    files: ["**/routes/**/*.ts", "**/ws/**/*.ts", "**/index.ts"],
    rules: {
      // Fastify plugin functions must be async per Fastify's contract,
      // even when the function body only calls server.get/post (sync registration).
      "@typescript-eslint/require-await": "off",
      // Fastify reply.send() and reply.status() return types don't resolve
      // cleanly under strictTypeChecked — these are safe Fastify API calls.
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unnecessary-condition": "off",
      "@typescript-eslint/return-await": "off",
      "no-console": "off",
    },
  },
  {
    ignores: ["**/dist/**", "**/node_modules/**", "**/*.js"],
  },
);
