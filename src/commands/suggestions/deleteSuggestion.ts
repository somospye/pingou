import {
	Command,
	type CommandContext,
	Declare,
	Label,
	Modal,
	StringSelectMenu,
	StringSelectOption,
} from "seyfert";
import { getRuntime } from "@/core/container";
import { ephemeral, status } from "@/discord/cards";
import { CUSTOM_IDS } from "@/discord/customIds";

// Un select de Discord admite hasta 25 opciones
const MAX_OPTIONS = 25;
const PREVIEW_CHARS = 90;

/** Primeras palabras de la sugerencia, cortadas en un espacio. */
export function suggestionPreview(text: string): string {
	const flat = text.replace(/\s+/g, " ").trim();
	if (flat.length <= PREVIEW_CHARS) return flat;
	const cut = flat.slice(0, PREVIEW_CHARS);
	const lastSpace = cut.lastIndexOf(" ");
	return `${cut.slice(0, lastSpace > 40 ? lastSpace : PREVIEW_CHARS)}…`;
}

/**
 * Abre un modal para elegir cuál de tus sugerencias borrar. La confirmación
 * y el borrado los hacen `deleteSuggestionModal.ts` y
 * `deleteSuggestionButton.ts`. No necesita intents: todo son interacciones y
 * Pingou borra sus propios mensajes.
 */
@Declare({
	name: "eliminar-sugerencia",
	description: "Elimina una de tus sugerencias",
})
export default class DeleteSuggestionCommand extends Command {
	override async run(ctx: CommandContext) {
		const runtime = getRuntime();
		const rows = await runtime.repos.community
			.findSuggestionsByUser(ctx.author.id, MAX_OPTIONS)
			.catch((error) => {
				runtime.logger.error({ error }, "failed to load suggestions");
				return null;
			});

		if (rows === null) {
			return ctx.write({
				...ephemeral(
					status("error", "No pude cargar tus sugerencias", "Prueba de nuevo en un rato."),
				),
			});
		}
		if (rows.length === 0) {
			return ctx.write({
				...ephemeral(
					status(
						"info",
						"No tienes sugerencias para eliminar",
						"Solo aparecen las que enviaste con /sugerir desde esta actualización.",
					),
				),
			});
		}

		const select = new StringSelectMenu()
			.setCustomId(CUSTOM_IDS.suggestionSelect)
			.setPlaceholder("Elige una sugerencia")
			.setOptions(
				rows.map((row) =>
					new StringSelectOption()
						.setLabel(suggestionPreview(row.content))
						.setDescription(
							`Enviada el ${row.createdAt.toLocaleDateString("es", { timeZone: "UTC" })}`,
						)
						.setValue(row.messageId),
				),
			);

		const modal = new Modal()
			.setCustomId(CUSTOM_IDS.suggestionDeleteModal)
			.setTitle("Eliminar sugerencia")
			.setComponents([
				new Label()
					.setLabel("Sugerencia")
					.setDescription("Elige la que quieres eliminar")
					.setComponent(select),
			]);

		return ctx.interaction.modal(modal);
	}
}
