import { ComponentCommand, type ComponentContext } from "seyfert";
import { getRuntime } from "@/core/container";
import { CUSTOM_IDS, parseAiForgetConfirm } from "@/discord/customIds";
import { buildStatus } from "@/discord/notices";

export default class AiForgetButton extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<"Button">) {
		return (
			parseAiForgetConfirm(ctx.customId) !== null || ctx.customId === CUSTOM_IDS.aiForgetCancel
		);
	}

	override async run(ctx: ComponentContext<"Button">) {
		if (ctx.customId === CUSTOM_IDS.aiForgetCancel) {
			return ctx.update(buildStatus("Cancelado", "Tu historial sigue guardado."));
		}

		const userId = parseAiForgetConfirm(ctx.customId);
		if (!userId) return ctx.update(buildStatus("Confirmación inválida"));
		if (ctx.author.id !== userId) return ctx.update(buildStatus("Esta confirmación no es tuya"));

		const deleted = await getRuntime()
			.memory.forget(userId)
			.catch(() => null);
		if (deleted === null) {
			return ctx.update(
				buildStatus("No se pudo borrar el historial", "Prueba de nuevo en un rato."),
			);
		}
		return ctx.update(
			buildStatus(
				"Historial borrado",
				deleted > 0
					? "Pingou ya no recuerda tus conversaciones anteriores."
					: "No tenías conversaciones guardadas.",
			),
		);
	}
}
