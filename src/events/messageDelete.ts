import { createEvent } from "seyfert";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { forumPostDeletedCard } from "@/discord/cards";

export default createEvent({
	data: { once: false, name: "messageDelete" },
	async run(message, client) {
		// Si el mensaje estaba en el starboard, su entrada se borra también
		await getRuntime().services.starboard.remove(message.id);
		// Y la IA olvida lo que había leído de ese mensaje
		await getRuntime()
			.pingou.forgetMessage(message.id)
			.catch((error) => getRuntime().logger.error({ error }, "pingou failed to forget message"));
		if (message.id !== message.channelId) return;
		const channel = await client.channels.fetch(message.channelId).catch(() => null);
		if (!channel?.isThread()) return;
		const forum = await client.channels.fetch(channel.parentId).catch(() => null);
		if (!forum?.isForum()) return;

		await client.channels
			.delete(channel.id, { reason: "Forum post starter message was deleted" })
			.catch(() => {});

		const runtime = getRuntime();
		await runtime.repos.community
			.recordDeletedForumPost({
				threadId: channel.id,
				forumId: forum.id,
				authorId: channel.ownerId ?? null,
				title: channel.name,
			})
			.catch((error) => runtime.logger.error({ error }, "failed to record deleted forum post"));

		await runtime.discord
			.sendMessage(CONFIG.CHANNELS.MOD_LOG, {
				...forumPostDeletedCard({
					title: channel.name,
					forumName: forum.name,
					authorId: channel.ownerId ?? null,
				}),
			})
			.catch((error) => runtime.logger.error({ error }, "failed to log forum post deletion"));
	},
});
