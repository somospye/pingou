import { Container, createEvent, Section, TextDisplay, Thumbnail } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { forumThreadCard } from "@/discord/cards";
import { buildIncoming } from "@/discord/pingouMessages";
import { transcribe } from "@/services/pingou/media";
import { classifyPost } from "@/utils/postQuality";

const processed = new Set<string>();

export default createEvent({
	data: { once: false, name: "threadCreate" },
	async run(thread, client) {
		if (processed.has(thread.id)) return;
		processed.add(thread.id);
		setTimeout(() => processed.delete(thread.id), 10_000);

		if (!(thread as { newlyCreated?: true }).newlyCreated) return;
		if (!thread.parentId) return;
		const forum = await client.channels.fetch(thread.parentId).catch(() => null);
		if (!forum?.isForum()) return;
		if (forum.parentId !== CONFIG.CATEGORIES.FORUMS) return;

		const ownerId = thread.ownerId ?? "0";
		const starter = await client.messages.fetch(thread.id, thread.id).catch(() => null);
		const isVague = classifyPost({ title: thread.name, body: starter?.content ?? "" }) === "vague";
		const lines = [`## Hola, <@${ownerId}>`, "Alguien ya te atenderá."];
		if (isVague)
			lines.push("-# Si puedes, agrega más detalles al post: así es más fácil que te ayuden.");

		const avatar = client.me.avatarURL();
		const text = new TextDisplay().setContent(lines.join("\n"));
		await client.messages
			.write(thread.id, {
				components: [
					new Container()
						.setColor(0x5865f2)
						.addComponents(
							avatar
								? new Section().addComponents(text).setAccessory(new Thumbnail().setMedia(avatar))
								: text,
						),
				],
				flags: MessageFlags.IsComponentsV2,
				allowed_mentions: { parse: [] },
			})
			.catch((error) => getRuntime().logger.error({ error }, "failed to send forum welcome"));

		// Pingou lee el post (título, mensaje, imágenes y archivos) y contesta abajo
		const runtime = getRuntime();
		const author = { authorId: ownerId, isDM: false, mentionsBot: false, content: "" };
		if (starter && runtime.pingou.enabled && (await runtime.pingou.mayRead(author))) {
			void buildIncoming(starter, client, {
				fetcher: fetch,
				transcribe: (name, data) => transcribe(runtime.pingouContext, name, data),
			})
				.then((incoming) =>
					runtime.pingou.answerNewPost(
						incoming ?? {
							id: starter.id,
							channelId: thread.id,
							channelName: thread.name,
							guildId: thread.guildId,
							authorId: ownerId,
							authorName: starter.author?.username ?? "alguien",
							content: "",
							mentionsBot: false,
							isDM: false,
							createdAt: Date.now(),
						},
						thread.name,
					),
				)
				.catch((error) => runtime.logger.error({ error }, "pingou failed to answer forum post"));
		}

		if (!CONFIG.CHANNELS.CHAT_PROGRAMADORES) return;
		await getRuntime()
			.discord.sendMessage(CONFIG.CHANNELS.CHAT_PROGRAMADORES, {
				...forumThreadCard({
					title: thread.name,
					threadId: thread.id,
					ownerId,
					guildId: thread.guildId ?? CONFIG.GUILD_ID,
					forumName: forum.name,
				}),
			})
			.catch(() => {});
	},
});
