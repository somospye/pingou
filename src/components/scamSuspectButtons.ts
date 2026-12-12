import { ComponentCommand, type ComponentContext } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import {
	COLORS,
	closeCardJson,
	ephemeral,
	noPermissionsCard,
	type RawComponent,
	timestamp,
} from "@/discord/cards";
import { parseScamSuspect } from "@/discord/customIds";

const STAFF_ROLES = [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER];

/** Botones del aviso de mensaje sospechoso: borrar y silenciar, o ignorar. */
export default class ScamSuspectButtons extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<"Button">) {
		return parseScamSuspect(ctx.customId) !== null;
	}

	override async run(ctx: ComponentContext<"Button">) {
		const parsed = parseScamSuspect(ctx.customId);
		if (!parsed) return;
		const roles = ctx.member?.roles.keys ?? [];
		if (!STAFF_ROLES.some((role) => roles.includes(role))) {
			return ctx.write({ ...ephemeral(noPermissionsCard()) });
		}

		let line = `Ignorado por <@${ctx.author.id}> · ${timestamp()}`;
		let color: number = COLORS.grey;
		if (parsed.remove) {
			const runtime = getRuntime();
			await runtime.discord.deleteMessage(parsed.channelId, parsed.messageId).catch(() => {});
			const member = await runtime.discord.fetchMember(
				ctx.guildId ?? CONFIG.GUILD_ID,
				parsed.userId,
			);
			const result = await runtime.services.scamGuard.punish({
				guildId: ctx.guildId ?? CONFIG.GUILD_ID,
				channelId: parsed.channelId,
				userId: parsed.userId,
				userTag: member?.username ?? parsed.userId,
				userAvatar: member?.avatarUrl,
				reason: "Enlace sospechoso de estafa",
				detail: "revisado por un moderador",
				moderatorId: ctx.author.id,
				moderatorTag: ctx.author.username,
			});
			line = result.muted
				? `Borrado y silenciado por <@${ctx.author.id}> · caso #${result.caseId} · ${timestamp()}`
				: `Borrado por <@${ctx.author.id}> · no se pudo silenciar: tiene más permisos que el bot · ${timestamp()}`;
			color = COLORS.red;
		}
		const raw = (ctx.message.components ?? []).map((c) => c.toJSON()) as unknown as RawComponent[];
		return ctx.update({
			components: closeCardJson(raw, line, color),
			flags: MessageFlags.IsComponentsV2,
		} as Parameters<typeof ctx.update>[0]);
	}
}
