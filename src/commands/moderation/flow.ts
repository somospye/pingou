import type { CommandContext } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import type { MemberInfo } from "@/core/ports";
import type { ModActionType } from "@/core/types";
import { errorEmbed, noPermissionsEmbed, rateLimitEmbed } from "@/discord/embeds";

export async function enforceLimit(
	ctx: CommandContext,
	actionType: ModActionType,
): Promise<boolean> {
	const { moderation } = getRuntime().services;
	const roles = ctx.member?.roles.keys ?? [];
	const check = await moderation.checkLimit(ctx.author.id, roles, actionType);
	if (check.allowed) return true;
	await ctx.editOrReply({
		embeds: [
			check.limit === 0 ? noPermissionsEmbed() : rateLimitEmbed(actionType, check.limit ?? 0),
		],
		flags: MessageFlags.Ephemeral,
	});
	return false;
}

export async function validateTarget(
	ctx: CommandContext,
	targetUserId: string,
	requireMember: boolean,
	selfActionMessage: string,
): Promise<{ ok: boolean; member: MemberInfo | null }> {
	const guildId = ctx.guildId;
	if (!guildId) return { ok: false, member: null };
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
		await ctx.editOrReply({
			embeds: [errorEmbed("Error", validation.message)],
			flags: MessageFlags.Ephemeral,
		});
		return { ok: false, member };
	}
	return { ok: true, member };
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
