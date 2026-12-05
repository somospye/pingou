import {
	ActionRow,
	Button,
	Command,
	type CommandContext,
	Container,
	Declare,
	TextDisplay,
} from "seyfert";
import { ButtonStyle, MessageFlags } from "seyfert/lib/types";
import { CUSTOM_IDS } from "@/discord/customIds";

@Declare({
	name: "olvidar",
	description: "Borra tu historial de conversación con la IA de Pingou",
})
export default class OlvidarCommand extends Command {
	override async run(ctx: CommandContext) {
		return ctx.write({
			components: [
				new Container()
					.setColor(0x5865f2)
					.addComponents(
						new TextDisplay().setContent(
							"**¿Borrar tu historial?**\n-# Pingou va a olvidar tus conversaciones anteriores. No se puede deshacer.",
						),
						new ActionRow<Button>().setComponents([
							new Button()
								.setCustomId(CUSTOM_IDS.aiForgetConfirm(ctx.author.id))
								.setLabel("Borrar")
								.setStyle(ButtonStyle.Danger),
							new Button()
								.setCustomId(CUSTOM_IDS.aiForgetCancel)
								.setLabel("Cancelar")
								.setStyle(ButtonStyle.Secondary),
						]),
					),
			],
			flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
		});
	}
}
