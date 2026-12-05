import { ComponentCommand, type ComponentContext, Label, Modal, TextInput } from "seyfert";
import { TextInputStyle } from "seyfert/lib/types";
import { CUSTOM_IDS, parseThreadReport } from "@/discord/customIds";

export default class ThreadReportButton extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<"Button">) {
		return parseThreadReport(ctx.customId) !== null;
	}

	override async run(ctx: ComponentContext<"Button">) {
		const parsed = parseThreadReport(ctx.customId);
		if (!parsed) return;
		const modal = new Modal()
			.setCustomId(CUSTOM_IDS.reportMessage(parsed.channelId, parsed.messageId))
			.setTitle("Reportar publicación")
			.setComponents([
				new Label()
					.setLabel("Motivo")
					.setComponent(
						new TextInput()
							.setCustomId("motivo")
							.setPlaceholder("Ej: pide dinero por adelantado o no da detalles")
							.setStyle(TextInputStyle.Paragraph)
							.setRequired(true),
					),
			]);
		await ctx.modal(modal);
	}
}
