import { Container, createEvent, Section, TextDisplay, Thumbnail } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { forumThreadEmbed } from "@/discord/embeds";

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
		if (!forum || !forum.isForum()) return;
		if (forum.parentId !== CONFIG.CATEGORIES.FORUMS) return;

		const ownerId = thread.ownerId ?? "0";
		const isVague = thread.name.trim().split(/\s+/).length < 3 || thread.name.trim().length < 15;
		const lines = [
			`## ¡Hola, <@${ownerId}>!`,
			"Alguien de la comunidad te va a ayudar pronto.",
			`-# Mientras tanto, puedes mencionarme (<@${client.me.id}>) con tu duda y te respondo.`,
		];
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

		if (!CONFIG.CHANNELS.CHAT_PROGRAMADORES) return;
		await getRuntime()
			.discord.sendMessage(CONFIG.CHANNELS.CHAT_PROGRAMADORES, {
				embeds: [
					forumThreadEmbed({
						title: thread.name,
						threadId: thread.id,
						ownerId,
						guildId: thread.guildId ?? CONFIG.GUILD_ID,
						forumName: forum.name,
					}),
				],
			})
			.catch(() => {});
	},
});
