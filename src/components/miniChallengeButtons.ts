import { ComponentCommand, type ComponentContext } from "seyfert";
import { miniChallengeService } from "@/services/miniChallenges";
import { ANSWER_PREFIX, TOP_ID } from "@/services/miniChallenges/messages";

/** Botones del mini reto: las respuestas y el top de la semana. */
export default class MiniChallengeButtons extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<typeof this.componentType>) {
		return (
			ctx.customId === TOP_ID || ctx.customId.startsWith(`${ANSWER_PREFIX}:`)
		);
	}

	override async run(ctx: ComponentContext<typeof this.componentType>) {
		if (ctx.customId === TOP_ID) {
			return ctx.write(await miniChallengeService.top(ctx.author.id));
		}

		const [, n, option] = ctx.customId.split(":").map(Number);
		if (n === undefined || option === undefined) return;
		const { isNew, reply } = await miniChallengeService.answer(
			n,
			option,
			ctx.author.id,
		);
		const message = isNew && (await miniChallengeService.render(n));
		if (!message) return ctx.write(reply);

		// Suma a esta persona al contador y después le responde en privado
		await ctx.update(message);
		return ctx.followup(reply);
	}
}
