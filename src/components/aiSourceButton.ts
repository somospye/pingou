import { ComponentCommand, type ComponentContext } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { getRuntime } from "@/core/container";
import { parseAiSources } from "@/discord/customIds";

export default class AISourceButton extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<"Button">) {
		return parseAiSources(ctx.customId) !== null;
	}

	override async run(ctx: ComponentContext<"Button">) {
		const key = parseAiSources(ctx.customId);
		const urls = key
			? await getRuntime()
					.memory.getSources(key)
					.catch(() => null)
			: null;
		if (!urls?.length) {
			return ctx.write({
				content: "Las fuentes de esta respuesta ya no están disponibles (expiraron tras una hora).",
				flags: MessageFlags.Ephemeral,
			});
		}
		const list = urls.map((url, index) => `${index + 1}. <${url}>`).join("\n");
		return ctx.write({
			content: `**Fuentes consultadas:**\n${list}`,
			flags: MessageFlags.Ephemeral,
		});
	}
}
