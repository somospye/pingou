import type { Message, UsingClient } from "seyfert";

const WEBHOOK_NAME = "Pingou";

interface CachedWebhook {
	id: string;
	token: string;
}

const cache = new Map<string, CachedWebhook>();

/**
 * Re-posts a censored message as the original user through a channel webhook.
 * In threads the webhook lives in the parent channel and the thread id is sent
 * as a query parameter.
 */
export async function repostAsUser(
	client: UsingClient,
	message: Message,
	content: string,
): Promise<void> {
	const channel = await client.channels.fetch(message.channelId);
	const isThread = channel.isThread();
	const webhookChannelId = isThread ? channel.parentId : message.channelId;
	if (!webhookChannelId) throw new Error(`Thread ${message.channelId} has no parent channel`);

	const webhook = await getWebhook(client, webhookChannelId);
	await client.webhooks.writeMessage(webhook.id, webhook.token, {
		body: {
			content,
			username: message.member?.displayName ?? message.author.username,
			avatar_url: message.member?.avatarURL() ?? message.author.avatarURL(),
			allowed_mentions: { parse: [] },
		},
		query: isThread ? { thread_id: message.channelId } : undefined,
	});
}

async function getWebhook(client: UsingClient, channelId: string): Promise<CachedWebhook> {
	const cached = cache.get(channelId);
	if (cached) return cached;

	const existing = (await client.webhooks.listFromChannel(channelId)).find(
		(webhook) => webhook.name === WEBHOOK_NAME && webhook.token,
	);
	const webhook = existing ?? (await client.webhooks.create(channelId, { name: WEBHOOK_NAME }));
	if (!webhook.token) throw new Error(`Webhook for channel ${channelId} has no token`);

	const entry = { id: webhook.id, token: webhook.token };
	cache.set(channelId, entry);
	return entry;
}
