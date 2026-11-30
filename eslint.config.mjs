import babelParser from "@babel/eslint-parser";

import exportsAtEnd from "./scripts/exports-at-end.mjs";

/** The repo's export convention, enforced with a local ESLint rule. */
export default [
	{
		ignores: ["dist/**", "node_modules/**", "coverage/**", ".cache/**"],
	},
	{
		files: ["src/**/*.ts", "test/**/*.ts", "test/**/*.mjs", "scripts/**/*.mjs"],
		languageOptions: {
			parser: babelParser,
			parserOptions: {
				requireConfigFile: false,
				sourceType: "module",
				ecmaVersion: "latest",
				babelOptions: {
					presets: ["@babel/preset-typescript"],
				},
			},
		},
		plugins: {
			local: { rules: { "exports-at-end": exportsAtEnd } },
		},
		rules: {
			"local/exports-at-end": "error",
		},
	},
];
