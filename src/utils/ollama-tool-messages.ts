import { type BaseMessage, ToolMessage } from "@langchain/core/messages";
import { ChatOllama } from "@langchain/ollama";

/**
 * The string a text-only block array carries, or `undefined` when the content
 * holds anything else. Only text is flattened: an image or file block has no
 * string form, and a provider that accepts blocks must still receive it.
 */
function textOnly(content: ToolMessage["content"]): string | undefined {
	if (typeof content === "string") return content;
	const texts = content.map((block) =>
		block.type === "text" ? block.text : undefined,
	);
	return texts.every((text): text is string => typeof text === "string")
		? texts.join("\n")
		: undefined;
}

/**
 * Ollama's adapter rejects a tool message whose content is not a string, while
 * deepagents' `read_file` answers with text blocks — the same text, wrapped.
 */
function flattenToolMessages(messages: BaseMessage[]): BaseMessage[] {
	let changed = false;
	const flattened = messages.map((message) => {
		if (!ToolMessage.isInstance(message) || typeof message.content === "string")
			return message;
		const content = textOnly(message.content);
		if (content === undefined) return message;
		changed = true;
		return new ToolMessage({
			content,
			tool_call_id: message.tool_call_id,
			name: message.name,
			id: message.id,
			artifact: message.artifact,
			status: message.status,
			metadata: message.metadata,
			additional_kwargs: message.additional_kwargs,
			response_metadata: message.response_metadata,
		});
	});
	return changed ? flattened : messages;
}

/**
 * Every Ollama client goes through this class, so nested subagents get the fix
 * without carrying middleware.
 */
class OllamaTextTools extends ChatOllama {
	override async *_streamResponseChunks(
		...args: Parameters<ChatOllama["_streamResponseChunks"]>
	) {
		const [messages, options, runManager] = args;
		yield* super._streamResponseChunks(
			flattenToolMessages(messages),
			options,
			runManager,
		);
	}
}

export { OllamaTextTools, flattenToolMessages };
