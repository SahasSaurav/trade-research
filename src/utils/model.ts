import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { AppConfig } from "@src/config/config.js";
import { providerSetup } from "@src/utils/provider.js";
import { initChatModel } from "langchain/chat_models/universal";

/**
 * A model reference from the environment: `provider/model`, or a bare model id
 * that keeps the configured provider.
 */
type ModelRef = {
	provider?: AppConfig["model"]["provider"];
	name: string;
};

/**
 * One model client, on the shared model unless a reference overrides it.
 * `initChatModel` resolves and imports the provider package, so this is async —
 * which is why `createWorkflow` is too.
 */
async function createModel(
	config: AppConfig,
	override?: ModelRef,
): Promise<BaseChatModel> {
	const provider = override?.provider ?? config.model.provider;
	const name = override?.name ?? config.model.name;
	const { spec, fields } = providerSetup(config, provider);

	return initChatModel(`${spec}:${name}`, {
		...fields,
		temperature: config.model.temperature,
	});
}

export type { ModelRef };
export { createModel };
