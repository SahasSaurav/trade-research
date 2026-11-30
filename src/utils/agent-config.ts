import type { RunnableConfig } from "@langchain/core/runnables";

type ConfigWithRecursionLimit = RunnableConfig & { recursionLimit?: number };

/**
 * The outer graph's recursion limit governs its own loop, not the agents it
 * calls. Forwarding it would cap a deep agent at 25 steps instead of the limit
 * it was built with, so each agent node strips it before invoking its agent.
 */
function innerAgentConfig(config?: RunnableConfig): RunnableConfig | undefined {
	if (!config) return config;
	const { recursionLimit: _outerLimit, ...inner } =
		config as ConfigWithRecursionLimit;
	return inner;
}

export { innerAgentConfig };
