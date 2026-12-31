import { AttachmentBuilder, PollBuilder, type UsingClient } from "seyfert";
import { ChannelType } from "seyfert/lib/types";
import { splitForDiscord } from "@/utils/aiReply";
import { channelViewer, plainName } from "./channels";
import type { ChatPort } from "./types";

/** Pingou hablando por Discord. Nunca menciona a nadie que no le haya hablado. */
export class DiscordPort implements ChatPort {
	constructor(
		private readonly client: UsingClient,
		private readonly guildId: string | undefined,
	) {}

	async listEmojis(): Promise<string[]> {
		return (await this.emojis()).map((emoji) => emoji.name);
	}

	private async emojis() {
		if (!this.guildId) return [];
		const cached = (await this.client.cache.emojis?.values(this.guildId)) ?? [];
		// Los que se perdieron con los boosts o son de un rol no los puede usar
		return cached.flatMap(({ id, name, animated, available, roles }) =>
			id && name && available !== false && !roles?.length
				? [{ id, name, animated: !!animated }]
				: [],
		);
	}

	/** Canales donde se escribe: texto, anuncios y foros. */
	private async textChannels() {
		if (!this.guildId) return [];
		const all =
			(await this.client.cache.channels?.valuesRaw(this.guildId)) ?? [];
		return all.flatMap((channel) => {
			const isForum = channel.type === ChannelType.GuildForum;
			const isText =
				isForum ||
				channel.type === ChannelType.GuildText ||
				channel.type === ChannelType.GuildAnnouncement;
			if (!isText || !channel.name) return [];
			const topic =
				"topic" in channel && typeof channel.topic === "string"
					? channel.topic
					: "";
			return [
				{ id: channel.id, name: plainName(channel.name), isForum, topic },
			];
		});
	}

	/**
	 * ":KEKW:" y "#ayuda" → el emoji y el enlace al canal, si existen. Las
	 * menciones quedan como texto normal, aunque alguien se las haga escribir.
	 */
	private async toDiscord(text: string): Promise<string> {
		const emojis = await this.emojis();
		const channels = await this.textChannels();
		return text
			.split(/(```[\s\S]*?```|`[^`\n]*`)/)
			.map((part, i) => {
				// Las partes impares son código: se dejan como están
				if (i % 2 === 1) return part;
				return (
					part
						.replace(/<@&\d+>/g, "ese rol")
						.replace(/<@!?\d+>/g, "esa persona")
						.replace(/@(?=everyone|here)/gi, "@\u200b")
						.replace(
							/(?<!<a?|\w):([a-z]\w{1,31}):(?!\w)/gi,
							(match, name: string) => {
								const found = emojis.find(
									(emoji) => emoji.name.toLowerCase() === name.toLowerCase(),
								);
								if (!found) return match;
								return `<${found.animated ? "a" : ""}:${found.name}:${found.id}>`;
							},
						)
						// A veces lo escribe como <#ayuda>
						.replace(/<(#[^\d\s>][^\s>]*)>/g, "$1")
						.replace(
							/(?<![\w/&<#])#([\p{L}\p{N}](?:[\p{L}\p{N}_-]*[\p{L}\p{N}])?)/gu,
							(match, name: string) => {
								const found = channels.find(
									(channel) =>
										channel.name.toLowerCase() === name.toLowerCase(),
								);
								return found ? `<#${found.id}>` : match;
							},
						)
				);
			})
			.join("")
			.trim();
	}

	async send(
		channelId: string,
		text: string,
		options: Parameters<ChatPort["send"]>[2] = {},
	): Promise<string> {
		const { replyTo, pingReply = false, mention, file } = options;
		let body = await this.toDiscord(text);
		if (mention) body = `<@${mention}> ${body}`;
		const chunks: Array<string | undefined> = splitForDiscord(body);
		if (!chunks.length) {
			// Un archivo puede ir sin texto; un mensaje vacío, no
			if (!file) throw new Error("el mensaje quedó vacío");
			chunks.push(undefined);
		}
		let firstId = "";
		for (const [i, content] of chunks.entries()) {
			const first = i === 0;
			const sent = await this.client.messages.write(channelId, {
				content,
				files:
					first && file
						? [
								new AttachmentBuilder()
									.setName(file.name)
									.setFile("buffer", Buffer.from(file.content, "utf8")),
							]
						: undefined,
				message_reference:
					first && replyTo
						? { message_id: replyTo, fail_if_not_exists: false }
						: undefined,
				allowed_mentions: {
					parse: [],
					users: mention ? [mention] : [],
					replied_user: first && pingReply,
				},
			});
			firstId ||= sent.id;
		}
		return firstId;
	}

	async react(channelId: string, messageId: string, emoji: string) {
		const found = (await this.emojis()).find((e) => e.name === emoji);
		const resolved = found ? `${found.name}:${found.id}` : emoji;
		await this.client.reactions.add(messageId, channelId, resolved);
	}

	async typing(channelId: string) {
		await this.client.channels.typing(channelId).catch(() => {});
	}

	async createThread(
		channelId: string,
		fromMessageId: string,
		name: string,
		text: string,
	) {
		const thread = await this.client.messages.thread(channelId, fromMessageId, {
			name,
			auto_archive_duration: 1440,
		});
		const messageId = await this.send(thread.id, text);
		return { threadId: thread.id, messageId };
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
		const sent = await this.client.messages.write(channelId, { poll });
		return sent.id;
	}

	async serverInfo(
		_channelId: string,
		roles: readonly string[],
	): Promise<string> {
		const { guildId } = this;
		if (!guildId) return "No estás en un server: esto es un mensaje privado";
		const canView = await channelViewer(this.client, guildId, roles);
		const channels = await this.textChannels();
		const lines: string[] = [];
		for (const { id, name, isForum, topic } of channels) {
			if (!(await canView(id))) continue;
			const about = topic ? `: ${topic.slice(0, 120)}` : "";
			lines.push(`#${name}${isForum ? " (foro)" : ""}${about}`);
		}
		const guild = await this.client.guilds.raw(guildId).catch(() => null);
		const rules = channels.find((c) => c.id === guild?.rules_channel_id);
		const where = rules
			? `Las reglas están en #${rules.name}.`
			: "No sé cuál es el canal de las reglas.";
		return `Canales:\n${lines.slice(0, 60).join("\n") || "(no los tengo a mano)"}\n\n${where} No las puedes leer (sin intents), así que manda a la gente ahí.`;
	}
}
