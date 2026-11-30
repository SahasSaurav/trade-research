/**
 * Keep exports at the end of the file, with type-only and value exports in
 * separate statements.
 *
 * Good:
 *   export type { Foo };
 *   export { bar };
 *
 * Bad:
 *   export { type Foo, bar };
 *   export { bar };
 *   const later = 1;
 */
const EXPORT_TYPES = new Set([
	"ExportNamedDeclaration",
	"ExportDefaultDeclaration",
	"ExportAllDeclaration",
]);

function isExport(node) {
	return EXPORT_TYPES.has(node.type);
}

function specifierKind(specifier, declaration) {
	if (declaration.exportKind === "type") return "type";
	return specifier.exportKind === "type" ? "type" : "value";
}

const rule = {
	meta: {
		type: "problem",
		schema: [],
		messages: {
			notAtEnd: "Exports must be the last statements in the file.",
			mixed: "Use separate `export type` and `export` statements.",
			typeInValue:
				"Type-only exports must use an `export type { ... }` statement.",
		},
	},
	create(context) {
		return {
			Program(node) {
				const firstExport = node.body.findIndex(isExport);
				if (firstExport === -1) return;

				for (const statement of node.body.slice(firstExport + 1)) {
					if (!isExport(statement)) {
						context.report({ node: statement, messageId: "notAtEnd" });
					}
				}
			},

			ExportNamedDeclaration(node) {
				const specifiers = node.specifiers ?? [];
				if (specifiers.length === 0) return;

				const kinds = new Set(
					specifiers.map((specifier) => specifierKind(specifier, node)),
				);
				if (kinds.size > 1) {
					context.report({ node, messageId: "mixed" });
					return;
				}

				if (
					node.exportKind === "value" &&
					specifiers.some(
						(specifier) => specifierKind(specifier, node) === "type",
					)
				) {
					context.report({ node, messageId: "typeInValue" });
				}
			},
		};
	},
};

export default rule;
