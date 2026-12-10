import { ComponentCommand, type ComponentContext, Label, Modal, TextInput } from "seyfert";
import { TextInputStyle } from "seyfert/lib/types";
import { CUSTOM_IDS, parseScamAppeal } from "@/discord/customIds";

/** Botón "Apelar" del MD de silencio por estafa: abre el modal con la razón. */
export default class ScamAppealButton extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<"Button">) {
		const parsed = parseScamAppeal(ctx.customId);
		return parsed !== null && !parsed.modal;
	}

	override async run(ctx: ComponentContext<"Button">) {
		const parsed = parseScamAppeal(ctx.customId);
		if (!parsed) return;
		const modal = new Modal()
			.setCustomId(CUSTOM_IDS.scamAppealModal(parsed.guildId, parsed.caseId))
			.setTitle("Apelar el silencio")
			.setComponents([
				new Label()
					.setLabel("¿Qué pasó?")
					.setDescription("Un moderador va a leer esto para decidir.")
					.setComponent(
						new TextInput()
							.setCustomId("razon")
							.setPlaceholder("Ej: me robaron la cuenta y ya cambié la contraseña")
							.setStyle(TextInputStyle.Paragraph)
							.setLength({ min: 10, max: 1000 })
							.setRequired(true),
					),
			]);
		await ctx.modal(modal);
	}
}
