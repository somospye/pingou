import {
	ActionRow,
	Button,
	ComponentCommand,
	type ComponentContext,
} from "seyfert";
import { ButtonStyle } from "seyfert/lib/types";
import { pingouService } from "@/services/pingou";

export const FORUM_AI_BUTTON_ID = "foro-respuesta-ia";

/**
 * Botón "Responder con IA" del mensaje de bienvenida en los posts de foro. Los
 * posts nuevos ya no lo llevan, pero sigue funcionando en los viejos. Al
 * tocarlo se desactiva para siempre, así no se pide dos veces.
 */
export default class AIReplyButton extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<typeof this.componentType>) {
		return ctx.customId === FORUM_AI_BUTTON_ID;
	}

	override async run(ctx: ComponentContext<typeof this.componentType>) {
		if (!ctx.guildId) return;

		// Responde a la interacción desactivando el botón en el mismo paso
		await ctx.update({
			components: [
				new ActionRow<Button>().setComponents([
					new Button()
						.setCustomId(FORUM_AI_BUTTON_ID)
						.setLabel("Responder con IA")
						.setEmoji("🤖")
						.setStyle(ButtonStyle.Primary)
						.setDisabled(true),
				]),
			],
		});

		await pingouService.answerForumPost(
			ctx.client,
			ctx.channelId,
			ctx.guildId,
			{
				id: ctx.author.id,
				name: ctx.member?.displayName ?? ctx.author.username,
				roles: ctx.member?.roles.keys ?? [],
			},
		);
	}
}
