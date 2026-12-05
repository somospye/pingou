import type { Message, UsingClient } from "seyfert";
import { CONFIG } from "@/config";

const URL_PATTERN = /https?:\/\/\S+/i;
const NOTICE_DELETE_MS = 15_000;

export async function handleMemes(message: Message, client: UsingClient): Promise<void> {
	if (!CONFIG.CHANNELS.MEMES || message.channelId !== CONFIG.CHANNELS.MEMES) return;
	const content = message.content ?? "";
	const hasMedia =
		message.attachments.length > 0 || message.embeds.length > 0 || URL_PATTERN.test(content);

	// Without MessageContent the text arrives empty; only act when we can see it.
	if (!hasMedia && content.trim().length > 0) {
		await message.delete("Mensaje sin multimedia en canal de memes").catch(() => {});
		const displayName = message.member?.displayName ?? message.author.username;
		const notice = await client.messages
			.write(CONFIG.CHANNELS.CHAT_GENERAL, {
				content: `<@${message.author.id}> **${displayName}**, en <#${CONFIG.CHANNELS.MEMES}> solo se permiten memes con imagen, video o link.`,
				allowed_mentions: { users: [message.author.id] },
			})
			.catch(() => null);
		if (notice) {
			setTimeout(() => {
				client.messages.delete(notice.id, notice.channelId).catch(() => {});
			}, NOTICE_DELETE_MS);
		}
		return;
	}

	if (!CONFIG.MEMES_REACTIONS.length) return;
	await Promise.all(
		CONFIG.MEMES_REACTIONS.map((emoji) =>
			client.reactions.add(message.id, message.channelId, emoji).catch(() => {}),
		),
	);
}
