import {
	ActionRow,
	Button,
	Container,
	MediaGallery,
	MediaGalleryItem,
	type Message,
	TextDisplay,
	type UsingClient,
} from "seyfert";
import type { ObjectToLower } from "seyfert/lib/common";
import {
	ButtonStyle,
	type GatewayMessageReactionAddDispatchData,
	MessageFlags,
} from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";

const STAR_THRESHOLD = 3;

export async function handleStarboard(
	reaction: ObjectToLower<GatewayMessageReactionAddDispatchData>,
	client: UsingClient,
): Promise<void> {
	if (reaction.emoji.name !== CONFIG.EMOJIS.STAR) return;
	if (!CONFIG.CHANNELS.STARBOARD) return;
	if (reaction.channelId === CONFIG.CHANNELS.STARBOARD) return;

	const runtime = getRuntime();
	const message = await client.messages
		.fetch(reaction.messageId, reaction.channelId, true)
		.catch((error) => {
			runtime.logger.error({ error }, "failed to fetch starboard message");
			return null;
		});
	if (!message) return;

	const starReaction = message.reactions?.find(
		(item) => (item.emoji.name ?? item.emoji.id) === CONFIG.EMOJIS.STAR,
	);
	const count = starReaction?.count ?? 0;
	const existingId = await runtime.repos.community.getStarboard(reaction.messageId);

	if (count < STAR_THRESHOLD) {
		if (!existingId) return;
		await client.messages
			.delete(existingId, CONFIG.CHANNELS.STARBOARD)
			.catch((error) => runtime.logger.warn({ error }, "failed to delete demoted starboard entry"));
		await runtime.repos.community.deleteStarboard(reaction.messageId).catch(() => {});
		return;
	}

	const content = buildStarboardContent(count, message);
	if (existingId) {
		await client.messages
			.edit(existingId, CONFIG.CHANNELS.STARBOARD, content)
			.catch((error) => runtime.logger.error({ error }, "failed to edit starboard entry"));
		return;
	}

	const posted = await client.messages.write(CONFIG.CHANNELS.STARBOARD, content).catch((error) => {
		runtime.logger.error({ error }, "failed to post starboard entry");
		return null;
	});
	if (posted) {
		await runtime.repos.community
			.setStarboard(reaction.messageId, posted.id, reaction.channelId)
			.catch(() => {});
	}
}

function buildStarboardContent(count: number, original: Message) {
	const container = new Container()
		.addComponents(
			new TextDisplay().setContent(
				`-# Mensaje de ${original.author.toString()} en <#${original.channelId}>`,
			),
		)
		.setColor(0x5865f2);

	if (original.content.length > 0) {
		container.addComponents(new TextDisplay().setContent(original.content));
	}
	if (original.attachments.length > 0) {
		const gallery = new MediaGallery();
		for (const attachment of original.attachments) {
			gallery.addItems(new MediaGalleryItem().setMedia(attachment.proxyUrl));
		}
		container.addComponents(gallery);
	}

	const buttons = new ActionRow().addComponents(
		new Button()
			.setStyle(ButtonStyle.Secondary)
			.setCustomId("starboard")
			.setDisabled(true)
			.setEmoji(CONFIG.EMOJIS.STAR)
			.setLabel(count.toString()),
		new Button().setStyle(ButtonStyle.Link).setURL(original.url).setLabel("Ir al mensaje"),
	);

	return {
		components: [container, buttons],
		flags: MessageFlags.IsComponentsV2,
	};
}
