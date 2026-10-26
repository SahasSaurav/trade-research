/** One line of text for a caught value; `String` alone prints `[object Object]`. */
function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export { errorMessage };
