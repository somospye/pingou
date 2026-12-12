import type { Message, UsingClient } from "seyfert";
import { CONFIG } from "@/config";
import { fileText, isAudio, isPdf, isTextFile } from "@/services/pingou/media";
import type { Incoming, IncomingFile } from "@/services/pingou/types";

/** Lo que el adaptador necesita además de Seyfert (se reemplaza en las pruebas). */
export interface IncomingDeps {
	fetcher: typeof fetch;
	transcribe(name: string, data: Uint8Array): Promise<string | null>;
}

type MentionedUser = Message["mentions"]["users"][number];

function displayName(user: MentionedUser): string {
	if ("displayName" in user && typeof user.displayName === "string") return user.displayName;
	if ("globalName" in user && typeof user.globalName === "string") return user.globalName;
	return "username" in user && typeof user.username === "string" ? user.username : "alguien";
}

function isBotUser(user: MentionedUser): boolean {
	if ("bot" in user && typeof user.bot === "boolean") return user.bot;
	if ("user" in user && user.user && typeof user.user === "object" && "bot" in user.user) {
		return Boolean(user.user.bot);
	}
	return false;
}

/** Texto con la mención al bot como @Pingou y las demás legibles. */
export function normalizeContent(message: Message, botId: string): string {
	const names = new Map(message.mentions.users.map((user) => [user.id, displayName(user)]));
	return (message.content ?? "")
		.replace(new RegExp(`<@!?${botId}>`, "g"), `@${CONFIG.AI.BOT_NAME}`)
		.replace(/<@!?(\d{17,20})>/g, (_whole, id: string) => `@${names.get(id) ?? "alguien"}`)
		.replace(/<@&\d{17,20}>/g, "@rol")
		.replace(/<#\d{17,20}>/g, "#canal")
		.replace(/<a?:(\w{2,32}):\d{17,20}>/g, ":$1:")
		.trim();
}

export function authorName(message: Message): string {
	return (
		message.member?.displayName ??
		("globalName" in message.author && typeof message.author.globalName === "string"
			? message.author.globalName
			: message.author.username)
	);
}

async function download(deps: IncomingDeps, url: string): Promise<Uint8Array | null> {
	const response = await deps.fetcher(url, { signal: AbortSignal.timeout(30_000) });
	return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
}

/** Imágenes para que las vea, audios transcritos y archivos de texto leídos. */
async function readAttachments(message: Message, deps: IncomingDeps) {
	const limits = CONFIG.AI.ATTACHMENTS;
	const images: string[] = [];
	const files: IncomingFile[] = [];
	const voice: string[] = [];
	const names: string[] = [];
	for (const attachment of message.attachments) {
		const name = attachment.filename ?? "archivo";
		const type = attachment.contentType ?? null;
		try {
			if (isAudio(name, type)) {
				const data =
					attachment.size <= limits.MAX_AUDIO_BYTES ? await download(deps, attachment.url) : null;
				const text = data ? await deps.transcribe(name, data) : null;
				voice.push(text ? `[mensaje de voz] ${text}` : "[mandó un audio]");
				continue;
			}
			names.push(name);
			if (type?.startsWith("image/") && attachment.size <= limits.MAX_IMAGE_BYTES) {
				if (images.length >= limits.MAX_IMAGES) continue;
				const data = await download(deps, attachment.url);
				if (data) images.push(`data:${type};base64,${Buffer.from(data).toString("base64")}`);
			} else if (
				(isTextFile(name, type) || isPdf(name, type)) &&
				attachment.size <= limits.MAX_TEXT_BYTES
			) {
				const data = await download(deps, attachment.url);
				const text = data ? await fileText(name, data, type) : null;
				if (text) files.push({ name, text });
			}
		} catch {
			// Un adjunto que no se pudo bajar no frena el mensaje
		}
	}
	return { images, files, voice, names };
}

/** Si el canal es un hilo o un post de un foro, y de quién. */
async function threadInfo(
	client: UsingClient,
	channelId: string,
): Promise<{
	name: string;
	thread?: Incoming["thread"];
}> {
	const channel = await client.channels.fetch(channelId).catch(() => null);
	if (!channel) return { name: "canal" };
	const name = "name" in channel && typeof channel.name === "string" ? channel.name : "canal";
	if (!channel.isThread()) return { name };
	const parent = await client.channels.fetch(channel.parentId).catch(() => null);
	return {
		name,
		thread: {
			kind: parent?.isForum() ? "forum" : "thread",
			parentName: parent && "name" in parent && typeof parent.name === "string" ? parent.name : "",
			ownerId: channel.ownerId ?? null,
		},
	};
}

/**
 * Pasa un mensaje de Discord al formato de la IA. Devuelve null si no hay
 * nada que leer (sin Message Content los mensajes ajenos llegan vacíos).
 */
export async function buildIncoming(
	message: Message,
	client: UsingClient,
	deps: IncomingDeps,
): Promise<Incoming | null> {
	const botId = client.me.id;
	const isDM = !message.guildId;
	const attachments = await readAttachments(message, deps);
	let content = [normalizeContent(message, botId), ...attachments.voice].filter(Boolean).join("\n");
	if (attachments.names.length)
		content = `${content} [adjuntó: ${attachments.names.join(", ")}]`.trim();
	if (!content) return null;
	const where = isDM ? { name: "DM" } : await threadInfo(client, message.channelId);
	return {
		id: message.id,
		channelId: message.channelId,
		channelName: where.name,
		guildId: message.guildId,
		authorId: message.author.id,
		authorName: authorName(message),
		content,
		replyToId: message.messageReference?.messageId,
		mentionsBot: message.mentions.users.some((user) => user.id === botId),
		mentionsOthers: message.mentions.users.some((user) => user.id !== botId && !isBotUser(user)),
		isDM,
		createdAt: message.createdTimestamp,
		images: attachments.images,
		files: attachments.files,
		thread: where.thread,
	};
}

/**
 * Mensajes anteriores del canal, la primera vez que lo ve desde que arrancó:
 * así tiene contexto aunque se haya reiniciado. En un hilo trae también el
 * mensaje que lo abrió (en un post del foro, la pregunta).
 */
export async function previousMessages(message: Message, client: UsingClient): Promise<Incoming[]> {
	const botId = client.me.id;
	const where = !message.guildId ? { name: "DM" } : await threadInfo(client, message.channelId);
	const limit = where.thread ? 100 : 30;
	const found: Message[] = [];
	if (where.thread) {
		const starter = await client.messages
			.fetch(message.channelId, message.channelId)
			.catch(() => null);
		if (starter) found.push(starter);
	}
	const before = await client.messages
		.list(message.channelId, { limit, before: message.id })
		.catch(() => []);
	found.push(...[...before].reverse());
	const result: Incoming[] = [];
	for (const m of found) {
		const own = m.author.id === botId;
		if (m.author.bot && !own) continue;
		const content =
			normalizeContent(m, botId) ||
			(m.attachments.length ? `[adjuntó: ${m.attachments.map((a) => a.filename).join(", ")}]` : "");
		if (!content) continue;
		result.push({
			id: m.id,
			channelId: message.channelId,
			channelName: where.name,
			guildId: message.guildId,
			authorId: own ? "bot" : m.author.id,
			authorName: own ? CONFIG.AI.BOT_NAME : authorName(m),
			content,
			replyToId: m.messageReference?.messageId,
			mentionsBot: false,
			isDM: !message.guildId,
			createdAt: m.createdTimestamp,
		});
	}
	return result;
}
