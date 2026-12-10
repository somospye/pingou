import { ComponentCommand, type ComponentContext, Label, Modal, TextInput } from "seyfert";
import { TextInputStyle } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { ephemeral, noPermissionsCard } from "@/discord/cards";
import { CUSTOM_IDS, parseScamAppealReview } from "@/discord/customIds";

const STAFF_ROLES = [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER];

/**
 * Botones del moderador sobre una apelación. Abren un formulario con una
 * respuesta opcional para el usuario; la decisión se aplica al enviarlo
 * (`scamAppealAnswer.ts`).
 */
export default class ScamAppealReview extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<"Button">) {
		return parseScamAppealReview(ctx.customId) !== null;
	}

	override async run(ctx: ComponentContext<"Button">) {
		const parsed = parseScamAppealReview(ctx.customId);
		if (!parsed) return;
		const roles = ctx.member?.roles.keys ?? [];
		if (!STAFF_ROLES.some((role) => roles.includes(role))) {
			return ctx.write({ ...ephemeral(noPermissionsCard()) });
		}

		const modal = new Modal()
			.setCustomId(
				CUSTOM_IDS.scamAppealAnswer(parsed.accepted, parsed.caseId, parsed.userId, ctx.message.id),
			)
			.setTitle(parsed.accepted ? "Quitar el silencio" : "Mantener el silencio")
			.setComponents([
				new Label()
					.setLabel("Respuesta para el usuario (opcional)")
					.setDescription("Le llega por MD junto con la decisión.")
					.setComponent(
						new TextInput()
							.setCustomId("respuesta")
							.setPlaceholder(
								parsed.accepted
									? "Ej: revisamos tu cuenta y todo está en orden"
									: "Ej: el enlace se mandó desde tu cuenta varias veces",
							)
							.setStyle(TextInputStyle.Paragraph)
							.setLength({ max: 1000 })
							.setRequired(false),
					),
			]);
		await ctx.modal(modal);
	}
}
