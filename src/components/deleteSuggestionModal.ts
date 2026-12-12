import { ActionRow, Button, ModalCommand, type ModalContext } from "seyfert";
import { ButtonStyle } from "seyfert/lib/types";
import { getRuntime } from "@/core/container";
import { COLORS, card, ephemeral, quote, status } from "@/discord/cards";
import { CUSTOM_IDS } from "@/discord/customIds";

/**
 * Envío del modal de /eliminar-sugerencia: comprueba que la sugerencia
 * elegida sea del usuario y siga publicada, y pide confirmación mostrando el
 * texto completo.
 */
export default class DeleteSuggestionModal extends ModalCommand {
	override filter(ctx: ModalContext) {
		return ctx.customId === CUSTOM_IDS.suggestionDeleteModal;
	}

	override async run(ctx: ModalContext) {
		const runtime = getRuntime();
		const value = ctx.getInputValue(CUSTOM_IDS.suggestionSelect, true);
		const messageId = Array.isArray(value) ? value[0] : value;

		const row = messageId
			? await runtime.repos.community.findSuggestion(messageId).catch(() => null)
			: null;
		if (!row || row.userId !== ctx.author.id) {
			return ctx.write({
				...ephemeral(
					status(
						"error",
						"No encontré esa sugerencia",
						"Prueba de nuevo con /eliminar-sugerencia.",
					),
				),
			});
		}

		// Si el mensaje ya no existe (lo borró el staff), se limpia el registro
		const message = await runtime.discord
			.fetchMessage(row.channelId, row.messageId)
			.catch(() => null);
		if (!message) {
			await runtime.repos.community.deleteSuggestion(row.messageId).catch(() => {});
			return ctx.write({
				...ephemeral(
					status(
						"info",
						"Esa sugerencia ya no existe",
						"Ya estaba eliminada, así que la saqué de tu lista.",
					),
				),
			});
		}

		return ctx.write({
			...ephemeral(
				card({
					color: COLORS.red,
					icon: "trash",
					title: "¿Eliminar esta sugerencia?",
					body: [quote(row.content)],
					rows: [
						new ActionRow<Button>().setComponents([
							new Button()
								.setCustomId(CUSTOM_IDS.suggestionDeleteConfirm(row.messageId))
								.setLabel("Eliminar")
								.setStyle(ButtonStyle.Danger),
							new Button()
								.setCustomId(CUSTOM_IDS.suggestionDeleteCancel)
								.setLabel("Cancelar")
								.setStyle(ButtonStyle.Secondary),
						]),
					],
					footer: ["Se borran el mensaje y su hilo. No se puede deshacer."],
				}),
			),
		});
	}
}
