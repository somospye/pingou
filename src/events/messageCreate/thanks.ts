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

const THANKS_PATTERN = new RegExp(
	`\\b(?:${CONFIG.OTHER.THANKS_TERMS.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`,
	"i",
);

function containsThanks(text: string): boolean {
	return THANKS_PATTERN.test(normalize(text));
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

	if (!(await isAllowedChannel(client, message))) return true;

	const receiverUsers = await resolveReceivers(message, client, giverId);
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

async function isAllowedChannel(client: UsingClient, message: Message): Promise<boolean> {
	const channel = await client.channels.fetch(message.channelId).catch(() => null);
	if (!channel) return false;
	if (channel.id === CONFIG.CHANNELS.CHAT_PROGRAMADORES) return true;
	if (!("parentId" in channel) || !channel.parentId) return false;
	if (channel.parentId === CONFIG.CATEGORIES.FORUMS) return true;
	const parent = await client.channels.fetch(channel.parentId).catch(() => null);
	return Boolean(parent && "parentId" in parent && parent.parentId === CONFIG.CATEGORIES.FORUMS);
}

async function resolveReceivers(
	message: Message,
	client: UsingClient,
	giverId: string,
): Promise<MentionUser[]> {
	const explicit = mentionUsers(message)
		.filter((user) => !user.bot && user.id !== giverId)
		.slice(0, 4);
	if (explicit.length > 0) return explicit;

	const replyAuthor = message.referencedMessage?.author;
	if (replyAuthor && !replyAuthor.bot && replyAuthor.id !== giverId) {
		return [{ id: replyAuthor.id, username: replyAuthor.username }];
	}

	const recent = await client.messages.list(message.channelId, { limit: 30 }).catch(() => []);
	const receivers: MentionUser[] = [];
	const seen = new Set<string>();
	for (const item of recent) {
		if (item.id === message.id || item.author.bot || item.author.id === giverId) continue;
		if (item.referencedMessage?.author?.id !== giverId || seen.has(item.author.id)) continue;
		seen.add(item.author.id);
		receivers.push({ id: item.author.id, username: item.author.username });
		if (receivers.length >= 4) break;
	}
	return receivers;
}
