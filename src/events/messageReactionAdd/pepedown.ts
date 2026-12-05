import type { UsingClient } from "seyfert";
import type { ObjectToLower } from "seyfert/lib/common";
import type { GatewayMessageReactionAddDispatchData } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";

const ROLE_DURATION_MS = 60 * 60 * 1000;

export async function handlePepedown(
	reaction: ObjectToLower<GatewayMessageReactionAddDispatchData>,
	client: UsingClient,
): Promise<void> {
	const { guildId, messageAuthorId: memberId } = reaction;
	if (!guildId || !memberId) return;
	if (reaction.emoji.id !== CONFIG.EMOJIS.PEPEDOWN) return;

	const runtime = getRuntime();
	const message = await client.messages
		.fetch(reaction.messageId, reaction.channelId)
		.catch(() => null);
	if (!message) return;
	const reactionObject = message.reactions?.find(
		(item) => item.emoji.id === reaction.emoji.id && item.emoji.name === reaction.emoji.name,
	);
	if ((reactionObject?.count ?? 0) < 5) return;

	const member = await client.members.fetch(guildId, memberId).catch(() => null);
	if (!member || member.roles.keys.includes(CONFIG.ROLES.PEPEDOWN)) return;

	await runtime.discord.addRole(guildId, memberId, CONFIG.ROLES.PEPEDOWN).catch(() => {});
	await runtime.discord
		.sendMessage(reaction.channelId, {
			content: `<@${memberId}> ahora tiene IQ negativo`,
			allowed_mentions: { users: [memberId] },
		})
		.catch(() => {});
	await runtime.services.tempRole.schedule(
		memberId,
		guildId,
		CONFIG.ROLES.PEPEDOWN,
		ROLE_DURATION_MS,
	);
}
