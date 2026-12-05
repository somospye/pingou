import { ModalCommand, type ModalContext } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { parseReport } from "@/discord/customIds";
import { buildStatus } from "@/discord/notices";

export default class ReportModal extends ModalCommand {
	override filter(ctx: ModalContext) {
		return parseReport(ctx.customId) !== null;
	}

	override async run(ctx: ModalContext) {
		const parsed = parseReport(ctx.customId);
		if (!parsed) {
			return ctx.write({
				content: "No se pudo procesar el reporte.",
				flags: MessageFlags.Ephemeral,
			});
		}
		const reason = ctx.getInputValue("motivo", true);
		const text = Array.isArray(reason) ? reason.join(", ") : reason;
		const runtime = getRuntime();

		if (parsed.kind === "user") {
			await runtime.services.report.sendReport({
				reporterId: ctx.author.id,
				reporterTag: ctx.author.username,
				reportedUserId: parsed.first,
				reason: text,
			});
			return ctx.write(
				buildStatus("Reporte enviado", "Gracias, el staff lo va a revisar.", { ephemeral: true }),
			);
		}

		const message = await ctx.client.messages
			.fetch(parsed.second ?? "", parsed.first)
			.catch(() => null);
		if (!message) {
			return ctx.write({
				content: "No se pudo acceder al mensaje reportado. Es posible que haya sido eliminado.",
				flags: MessageFlags.Ephemeral,
			});
		}

		await runtime.services.report.sendReport({
			reporterId: ctx.author.id,
			reporterTag: ctx.author.username,
			reportedUserId: message.author.id,
			reportedTag: message.author.username,
			reason: text,
			messageUrl: `https://discord.com/channels/${ctx.guildId ?? CONFIG.GUILD_ID}/${parsed.first}/${parsed.second ?? ""}`,
			messageExcerpt: message.content ? message.content.slice(0, 300) : undefined,
		});
		return ctx.write(
			buildStatus("Reporte enviado", "Gracias, el staff lo va a revisar.", { ephemeral: true }),
		);
	}
}
