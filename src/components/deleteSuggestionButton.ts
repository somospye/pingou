import { ComponentCommand, type ComponentContext } from "seyfert";
import { getRuntime } from "@/core/container";
import { status } from "@/discord/cards";
import { CUSTOM_IDS, parseSuggestionDelete } from "@/discord/customIds";

type Ctx = ComponentContext<"Button">;

/**
 * Botones de la confirmación de /eliminar-sugerencia. Al confirmar borra el
 * mensaje de la sugerencia, su hilo y el registro. Si el mensaje ya no
 * existía, solo limpia el registro y lo avisa.
 */
export default class DeleteSuggestionButton extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: Ctx) {
		return (
			parseSuggestionDelete(ctx.customId) !== null ||
			ctx.customId === CUSTOM_IDS.suggestionDeleteCancel
		);
	}

	override async run(ctx: Ctx) {
		if (ctx.customId === CUSTOM_IDS.suggestionDeleteCancel) {
			return ctx.update(status("info", "Cancelado", "Tu sugerencia sigue publicada."));
		}

		const runtime = getRuntime();
		const messageId = parseSuggestionDelete(ctx.customId) ?? "";
		const row = await runtime.repos.community.findSuggestion(messageId).catch(() => null);
		if (!row || row.userId !== ctx.author.id) {
			return ctx.update(
				status("error", "No encontré esa sugerencia", "Puede que ya la hayas eliminado."),
			);
		}

		// La sugerencia es un mensaje de Pingou, así que puede borrarla sin
		// permisos extra. Si ya no existe (la borró el staff), seguimos igual.
		const deleted = await runtime.discord
			.deleteMessage(row.channelId, row.messageId)
			.then(() => true)
			.catch(() => false);
		// El hilo de la sugerencia comparte id con el mensaje
		await runtime.discord
			.deleteChannel(row.messageId, "Sugerencia eliminada por su autor")
			.catch(() => {});
		await runtime.repos.community
			.deleteSuggestion(row.messageId)
			.catch((error) => runtime.logger.error({ error }, "failed to delete suggestion row"));

		return ctx.update(
			deleted
				? status("success", "Sugerencia eliminada")
				: status("info", "Esa sugerencia ya no existía", "La saqué de tu lista."),
		);
	}
}
