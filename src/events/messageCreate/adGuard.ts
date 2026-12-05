import type { Message, UsingClient } from "seyfert";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { adRepostDMEmbed } from "@/discord/embeds";

const NOTICE_DELETE_MS = 15_000;

export async function handleAdGuard(message: Message, client: UsingClient): Promise<boolean> {
	if (!CONFIG.AD_GUARD.CHANNELS.includes(message.channelId)) return false;
	const attachmentNames = message.attachments.map((attachment) => attachment.filename).join(" ");
	const comparable = `${message.content ?? ""} ${attachmentNames}`.trim();
	if (!comparable) return false;

	const runtime = getRuntime();
	const previous = await runtime.services.adGuard.checkRepost(
		message.author.id,
		message.channelId,
		comparable,
	);
	if (!previous) {
		await runtime.services.adGuard.recordPost(message.author.id, message.channelId, comparable);
		return false;
	}

	await message.delete("Repeated self-promotion within the cooldown window").catch(() => {});
	const retryTimestamp = Math.floor(
		runtime.services.adGuard.repostExpiresAt(previous.createdAt).getTime() / 1000,
	);

	try {
		await runtime.discord.sendDM(message.author.id, {
			embeds: [
				adRepostDMEmbed({
					channelId: message.channelId,
					windowDays: CONFIG.AD_GUARD.WINDOW_DAYS,
					retryTimestamp,
				}),
			],
		});
	} catch {
		const notice = await client.messages
			.write(message.channelId, {
				content: `<@${message.author.id}> tu publicación fue eliminada por repetirse en los últimos ${CONFIG.AD_GUARD.WINDOW_DAYS} días. Podrás volver a publicarla <t:${retryTimestamp}:R>.`,
				allowed_mentions: { users: [message.author.id] },
			})
			.catch(() => null);
		if (notice) {
			setTimeout(() => {
				client.messages.delete(notice.id, message.channelId).catch(() => {});
			}, NOTICE_DELETE_MS);
		}
	}
	return true;
}
