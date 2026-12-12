import { AttachmentBuilder, PollBuilder, type UsingClient } from "seyfert";
import type { ChatPort } from "@/services/pingou/types";

type WriteBody = Parameters<UsingClient["messages"]["write"]>[1];

interface CachedEmoji {
	id: string;
	name: string;
	animated: boolean;
}

/** Parte en trozos de 2000 sin cortar líneas si se puede. */
export function splitMessage(text: string, max = 2000): string[] {
	const parts: string[] = [];
	let rest = text;
	while (rest.length > max) {
		const cut = rest.lastIndexOf("\n", max);
		const at = cut > max / 2 ? cut : max;
		parts.push(rest.slice(0, at));
		rest = rest.slice(at).trimStart();
	}
	parts.push(rest);
	return parts;
}

/**
 * La IA de Pingou hablando por Discord (Seyfert). Nunca hace ping a nadie
 * salvo en los recordatorios, a la persona que lo pidió.
 */
export class SeyfertPingouPort implements ChatPort {
	/** Canal → server, para encontrar los emojis y canales del server. */
	private readonly guildOf = new Map<string, string>();

	constructor(
		private readonly client: UsingClient,
		readonly canReadAll: boolean,
	) {}

	/** El adaptador de eventos avisa de qué server es cada canal. */
	rememberGuild(channelId: string, guildId: string | undefined): void {
		if (guildId) this.guildOf.set(channelId, guildId);
	}

	private emojis(channelId: string): CachedEmoji[] {
		const guildId = this.guildOf.get(channelId);
		const cached = guildId ? this.client.cache.emojis?.values(guildId) : undefined;
		if (!Array.isArray(cached)) return [];
		return cached.flatMap((emoji) =>
			emoji.id && emoji.name
				? [{ id: emoji.id, name: emoji.name, animated: Boolean(emoji.animated) }]
				: [],
		);
	}

	private findEmoji(channelId: string, name: string): CachedEmoji | undefined {
		const wanted = name.toLowerCase();
		return this.emojis(channelId).find((emoji) => emoji.name.toLowerCase() === wanted);
	}

	/** ":KEKW:" → el emoji real del server. Los que no existen se quitan. */
	withServerEmojis(channelId: string, text: string): string {
		return text
			.replace(/(?<!<a?):(\w{2,32}):(?!\d)/g, (_whole, name: string) => {
				const found = this.findEmoji(channelId, name);
				return found ? `<${found.animated ? "a" : ""}:${found.name}:${found.id}>` : "";
			})
			.replace(/ {2,}/g, " ")
			.trim();
	}

	async send(
		channelId: string,
		text: string,
		replyToId?: string,
		pingUserId?: string,
	): Promise<string> {
		let body = this.withServerEmojis(channelId, text);
		if (pingUserId) body = `<@${pingUserId}> ${body}`;
		let firstId = "";
		for (const [i, part] of splitMessage(body).entries()) {
			const sent = await this.client.messages.write(channelId, {
				content: part,
				...(i === 0 && replyToId
					? { message_reference: { message_id: replyToId, fail_if_not_exists: false } }
					: {}),
				allowed_mentions: {
					parse: [],
					users: pingUserId ? [pingUserId] : [],
					replied_user: false,
				},
			} as WriteBody);
			firstId ||= sent.id;
		}
		return firstId;
	}

	async react(channelId: string, messageId: string, emoji: string): Promise<void> {
		// Emoji del server (:KEKW:): se busca por nombre; si no existe, uno parecido
		const custom = emoji.match(/^:(\w+):$/)?.[1];
		if (custom) {
			const found = this.findEmoji(channelId, custom);
			const fallback = /kek|lul|lol|jaja|xd/i.test(custom) ? "🤣" : "👀";
			await this.client.reactions.add(
				messageId,
				channelId,
				found ? `${found.name}:${found.id}` : fallback,
			);
			return;
		}
		await this.client.reactions.add(messageId, channelId, emoji);
	}

	async typing(channelId: string): Promise<void> {
		await this.client.channels.typing(channelId).catch(() => {});
	}

	async sendFile(
		channelId: string,
		fileName: string,
		content: string,
		text?: string,
	): Promise<string> {
		const file = new AttachmentBuilder()
			.setName(fileName)
			.setFile("buffer", Buffer.from(content, "utf8"));
		const sent = await this.client.messages.write(channelId, {
			...(text ? { content: this.withServerEmojis(channelId, text) } : {}),
			files: [file],
			allowed_mentions: { parse: [] },
		} as WriteBody);
		return sent.id;
	}

	async createThread(
		channelId: string,
		fromMessageId: string,
		name: string,
		text: string,
	): Promise<string> {
		const thread = await this.client.messages.thread(channelId, fromMessageId, {
			name,
			auto_archive_duration: 1440,
		});
		this.rememberGuild(thread.id, this.guildOf.get(channelId));
		const sent = await this.client.messages.write(thread.id, {
			content: this.withServerEmojis(channelId, text),
			allowed_mentions: { parse: [] },
		} as WriteBody);
		return sent.id;
	}

	async createPoll(
		channelId: string,
		question: string,
		answers: string[],
		hours: number,
	): Promise<string> {
		const poll = new PollBuilder()
			.setQuestion({ text: question })
			.setAnswers(answers.map((text) => ({ text })))
			.setDuration(hours)
			.allowMultiselect(false);
		const sent = await this.client.messages.write(channelId, { poll } as WriteBody);
		return sent.id;
	}

	listEmojis(channelId: string): string[] {
		return this.emojis(channelId).map((emoji) => emoji.name);
	}

	/** Canales de texto y foros con su descripción, y las reglas si se pueden leer. */
	async serverInfo(channelId: string): Promise<string> {
		const guildId = this.guildOf.get(channelId);
		if (!guildId) return "No estoy en un server";
		const all = (await this.client.cache.channels?.values(guildId)) ?? [];
		const lines = all
			.filter((channel) => channel.type === 0 || channel.type === 15)
			.sort((a, b) =>
				"position" in a && "position" in b ? Number(a.position) - Number(b.position) : 0,
			)
			.slice(0, 40)
			.map((channel) => {
				const topic = "topic" in channel && typeof channel.topic === "string" ? channel.topic : "";
				return `#${"name" in channel ? channel.name : channel.id}${topic ? `: ${topic.slice(0, 120)}` : ""}`;
			});
		const rules = await this.rules(guildId);
		return `Canales:\n${lines.join("\n") || "(no los tengo en caché)"}${rules ? `\n\nReglas:\n${rules}` : "\n\n(No pude leer el canal de reglas.)"}`;
	}

	private async rules(guildId: string): Promise<string> {
		try {
			const guild = await this.client.guilds.fetch(guildId);
			const rulesId =
				"rulesChannelId" in guild && typeof guild.rulesChannelId === "string"
					? guild.rulesChannelId
					: null;
			if (!rulesId) return "";
			const messages = await this.client.messages.list(rulesId, { limit: 5 });
			return messages
				.map(
					(message) =>
						message.content ||
						message.embeds
							.map((embed) => `${embed.title ?? ""} ${embed.description ?? ""}`)
							.join(" "),
				)
				.filter((text) => text.trim())
				.reverse()
				.join("\n")
				.slice(0, 2500);
		} catch {
			return "";
		}
	}
}
