import type { CommandContext } from "seyfert";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import type { ModActionType } from "@/core/types";
import { ephemeral, errorCard, noPermissionsCard, rateLimitCard } from "@/discord/cards";

export async function enforceLimit(
	ctx: CommandContext,
	actionType: ModActionType,
): Promise<boolean> {
	const { moderation } = getRuntime().services;
	const roles = ctx.member?.roles.keys ?? [];
	const check = await moderation.checkLimit(ctx.author.id, roles, actionType);
	if (check.allowed) return true;
	await ctx.editOrReply({
		...ephemeral(
			check.reason === "no-permission"
				? noPermissionsCard()
				: rateLimitCard(actionType, check.limit ?? 0),
		),
	});
	return false;
}

export async function validateTarget(
	ctx: CommandContext,
	targetUserId: string,
	requireMember: boolean,
	selfActionMessage: string,
): Promise<boolean> {
	const guildId = ctx.guildId;
	if (!guildId) return false;
	const runtime = getRuntime();
	const member = await runtime.discord.fetchMember(guildId, targetUserId);
	const validation = runtime.services.moderation.validateTarget({
		targetUserId,
		authorId: ctx.author.id,
		targetMember: member,
		requireMember,
		moderatorRoles: ctx.member?.roles.keys ?? [],
		selfActionMessage,
	});
	if (!validation.ok) {
		await ctx.editOrReply({ ...ephemeral(errorCard("Error", validation.message)) });
		return false;
	}
	return true;
}

export async function notifyWithFallback(
	userId: string,
	dmPayload: Record<string, unknown>,
	fallbackContent: string,
): Promise<void> {
	const { discord } = getRuntime();
	try {
		await discord.sendDM(userId, dmPayload);
	} catch {
		await discord
			.sendMessage(CONFIG.CHANNELS.CHAT_GENERAL, {
				content: `<@${userId}> ${fallbackContent}`,
				allowed_mentions: { parse: [] },
			})
			.catch(() => {});
	}
}
