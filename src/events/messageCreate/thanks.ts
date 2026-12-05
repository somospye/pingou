import type { Message, UsingClient } from "seyfert";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { repApproveRow } from "@/discord/components";
import { repNotificationEmbed } from "@/discord/embeds";

type MentionUser = { id: string; username: string; bot?: boolean };

function normalize(text: string): string {
	return text
		.toLowerCase()
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

function containsThanks(text: string): boolean {
	const value = normalize(text);
	return CONFIG.OTHER.THANKS_TERMS.some((term) => new RegExp(`\\b${term}\\b`).test(value));
}

function mentionUsers(message: Message): MentionUser[] {
	const users = message.mentions.users as unknown;
	if (Array.isArray(users)) return users as MentionUser[];
	if (users instanceof Map) return [...users.values()] as MentionUser[];
	if (users && typeof users === "object") return Object.values(users) as MentionUser[];
	return [];
}

export async function handleThanks(message: Message, client: UsingClient): Promise<boolean> {
	if (!CONFIG.CHANNELS.REP_NOTIFICATION) return false;
	const content = message.content ?? "";
	if (!containsThanks(content)) return false;

	const giverId = message.author.id;
	const guildId = message.guildId;
	if (!guildId) return true;

	const channel = await client.channels.fetch(message.channelId).catch(() => null);
	if (!channel) return true;
	const allowed =
		channel.id === CONFIG.CHANNELS.CHAT_PROGRAMADORES ||
		("parentId" in channel && channel.parentId === CONFIG.CATEGORIES.FORUMS) ||
		("parentId" in channel && channel.parentId
			? await client.channels
					.fetch(channel.parentId)
					.then((parent) => "parentId" in parent && parent.parentId === CONFIG.CATEGORIES.FORUMS)
					.catch(() => false)
			: false);
	if (!allowed) return true;

	const explicitMentions = mentionUsers(message)
		.filter((user) => !user.bot && user.id !== giverId)
		.slice(0, 4);
	const replyAuthor = message.referencedMessage?.author;
	const replyReceiver =
		replyAuthor && !replyAuthor.bot && replyAuthor.id !== giverId ? replyAuthor : null;

	let receiverUsers: MentionUser[] = [];
	if (explicitMentions.length > 0) {
		receiverUsers = explicitMentions;
	} else if (replyReceiver) {
		receiverUsers = [{ id: replyReceiver.id, username: replyReceiver.username }];
	} else {
		const recent = await client.messages.list(message.channelId, { limit: 30 }).catch(() => []);
		const seen = new Set<string>();
		for (const item of recent) {
			if (item.id === message.id) continue;
			if (item.author.bot || item.author.id === giverId) continue;
			if (item.referencedMessage?.author?.id !== giverId) continue;
			if (seen.has(item.author.id)) continue;
			seen.add(item.author.id);
			receiverUsers.push({ id: item.author.id, username: item.author.username });
			if (receiverUsers.length >= 4) break;
		}
	}
	if (receiverUsers.length === 0) return true;

	const messageUrl = `https://discord.com/channels/${guildId}/${message.channelId}/${message.id}`;
	const embed = repNotificationEmbed({
		giverId,
		giverName: message.author.username,
		receivers: receiverUsers.map((user) => ({ id: user.id, name: user.username })),
		messageUrl,
		channelId: message.channelId,
		thanksContent: content,
		referencedContent: message.referencedMessage?.content ?? null,
	});

	const runtime = getRuntime();
	const notification = await runtime.discord.sendMessage(CONFIG.CHANNELS.REP_NOTIFICATION, {
		embeds: [embed],
		components: [repApproveRow(receiverUsers)],
	});

	await Promise.all(
		receiverUsers.map((receiver, index) =>
			runtime.repos.reputation
				.createPending({
					id: `${notification.id}-${index}`,
					giverId,
					receiverId: receiver.id,
					originalMessageId: message.id,
					originalChannelId: message.channelId,
				})
				.catch((error) => runtime.logger.error({ error }, "failed to create pending rep")),
		),
	);

	return true;
}
