import babelParser from "@babel/eslint-parser";
import { Linter } from "eslint";
import { describe, expect, it } from "vitest";

import rule from "../scripts/exports-at-end.mjs";

const linter = new Linter();
const config = {
	files: ["**/*.ts"],
	languageOptions: {
		parser: babelParser,
		parserOptions: {
			requireConfigFile: false,
			sourceType: "module",
			ecmaVersion: "latest",
			babelOptions: { presets: ["@babel/preset-typescript"] },
		},
	},
	plugins: { local: { rules: { "exports-at-end": rule } } },
	rules: { "local/exports-at-end": "error" },
};

function messageIds(code) {
	return linter
		.verify(code, [config], "case.ts")
		.map((message) => message.messageId);
}

describe("exports-at-end", () => {
	it("accepts type and value exports at the end", () => {
		const code = `type Foo = string;
const bar = 1;
export type { Foo };
export { bar };`;

		expect(messageIds(code)).toEqual([]);
	});

	it("rejects a statement after an export", () => {
		const code = `export const a = 1;
const later = 2;`;

		expect(messageIds(code)).toEqual(["notAtEnd"]);
	});

	it("rejects a mixed type and value export", () => {
		const code = `type Foo = string;
const bar = 1;
export { type Foo, bar };`;

		expect(messageIds(code)).toEqual(["mixed"]);
	});

	it("rejects a type-only specifier in a plain export", () => {
		const code = `type Foo = string;
export { type Foo };`;

		expect(messageIds(code)).toEqual(["typeInValue"]);
	});
});
