import { ModalCommand, type ModalContext } from "seyfert";
import { getRuntime } from "@/core/container";
import { ephemeral, status } from "@/discord/cards";
import { parseScamAppeal } from "@/discord/customIds";

/** Envío de la apelación: se la manda al staff una sola vez por caso. */
export default class ScamAppealModal extends ModalCommand {
	override filter(ctx: ModalContext) {
		return parseScamAppeal(ctx.customId)?.modal === true;
	}

	override async run(ctx: ModalContext) {
		const parsed = parseScamAppeal(ctx.customId);
		if (!parsed) return;
		const appeal = String(ctx.getInputValue("razon", true)).trim();
		const result = await getRuntime().services.scamGuard.submitAppeal({
			guildId: parsed.guildId,
			caseId: parsed.caseId,
			userId: ctx.author.id,
			userTag: ctx.author.username,
			appeal,
		});
		const reply =
			result === "sent"
				? status(
						"success",
						"Enviamos tu apelación",
						"Un moderador la va a revisar y te avisaremos por aquí.",
					)
				: result === "duplicate"
					? status("info", "Ya apelaste este caso", "Un moderador la está revisando.")
					: status(
							"error",
							"No encontré ese caso",
							"Si crees que es un error, escríbele al staff.",
						);
		return ctx.write({ ...ephemeral(reply) });
	}
}
