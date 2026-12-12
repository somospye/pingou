import { ModalCommand, type ModalContext } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import {
	COLORS,
	closeCardJson,
	ephemeral,
	noPermissionsCard,
	quote,
	type RawComponent,
	timestamp,
} from "@/discord/cards";
import { parseScamAppealAnswer } from "@/discord/customIds";

const STAFF_ROLES = [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER];

/**
 * Decisión del moderador sobre una apelación: quita o mantiene el silencio,
 * le avisa al usuario por MD (con la respuesta, si escribió una) y cierra la
 * tarjeta de la apelación.
 */
export default class ScamAppealAnswer extends ModalCommand {
	override filter(ctx: ModalContext) {
		return parseScamAppealAnswer(ctx.customId) !== null;
	}

	override async run(ctx: ModalContext) {
		const parsed = parseScamAppealAnswer(ctx.customId);
		if (!parsed) return;
		const roles = ctx.member?.roles.keys ?? [];
		if (!STAFF_ROLES.some((role) => roles.includes(role))) {
			return ctx.write({ ...ephemeral(noPermissionsCard()) });
		}

		const response = String(ctx.getInputValue("respuesta") ?? "").trim();
		await getRuntime().services.scamGuard.resolveAppeal({
			guildId: ctx.guildId ?? CONFIG.GUILD_ID,
			caseId: parsed.caseId,
			userId: parsed.userId,
			accepted: parsed.accepted,
			response: response || undefined,
		});

		const line = parsed.accepted
			? `Silencio quitado por <@${ctx.author.id}> · ${timestamp()}`
			: `Silencio mantenido por <@${ctx.author.id}> · ${timestamp()}`;
		const original = await ctx.client.messages
			.fetch(parsed.messageId, ctx.channelId)
			.catch(() => null);
		const raw = (original?.components ?? []).map((c) => c.toJSON()) as unknown as RawComponent[];
		return ctx.update({
			components: closeCardJson(
				raw,
				line,
				parsed.accepted ? COLORS.green : COLORS.grey,
				response ? `**Respuesta enviada**\n${quote(response, 1000)}` : undefined,
			),
			flags: MessageFlags.IsComponentsV2,
		} as Parameters<typeof ctx.update>[0]);
	}
}
