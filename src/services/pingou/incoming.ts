import type { Message, UsingClient } from "seyfert";
import { ChannelType } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { channelViewer, plainName } from "./channels";
import { fileText, isAudio, isPdf, isTextFile, transcribe } from "./media";
import { BOT_NAME } from "./prompts";
import type { Incoming, IncomingFile } from "./types";

const { ATTACHMENTS } = CONFIG.AI;
const IMAGE = /^image\/(png|jpe?g|webp|gif)\b/;
const MAX_REPLY_CHARS = 1_500;

/** Texto con menciones, canales y emojis como los escribiría una persona. */
async function readable(
	client: UsingClient,
	content: string,
	names: ReadonlyMap<string, string>,
): Promise<string> {
	const channels = new Map<string, string>();
	for (const [, id = ""] of content.matchAll(/<#(\d{17,20})>/g)) {
		const channel = await client.cache.channels?.raw(id);
		if (channel?.name) channels.set(id, plainName(channel.name));
	}
	return content
		.replace(/<@!?(\d{17,20})>/g, (_, id: string) =>
			id === client.me.id ? `@${BOT_NAME}` : `@${names.get(id) ?? "alguien"}`,
		)
		.replace(/<@&\d{17,20}>/g, "@rol")
		.replace(
			/<#(\d{17,20})>/g,
			(_, id: string) => `#${channels.get(id) ?? "canal"}`,
		)
		.replace(/<a?:(\w{2,32}):\d{17,20}>/g, ":$1:")
		.trim();
}

async function download(url: string): Promise<Uint8Array<ArrayBuffer>> {
	const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return new Uint8Array(await res.arrayBuffer());
}

/**
 * Lee los adjuntos: imágenes para que las vea, audios transcritos y archivos
 * de texto. `notes` es lo que se agrega al mensaje para que sepa qué mandaron.
 */
async function readAttachments(message: Message) {
	const images: string[] = [];
	const files: IncomingFile[] = [];
	const notes: string[] = [];
	for (const attachment of message.attachments) {
		const { filename: name, contentType, size, url } = attachment;
		const type = contentType ?? "";
		try {
			if (isAudio(name, type) && size <= ATTACHMENTS.MAX_AUDIO_BYTES) {
				const text = await transcribe(name, () => download(url));
				if (text) {
					notes.push(`[mensaje de voz] ${text}`);
					continue;
				}
			} else if (IMAGE.test(type) && size <= ATTACHMENTS.MAX_IMAGE_BYTES) {
				if (images.length < ATTACHMENTS.MAX_IMAGES) {
					const data = Buffer.from(await download(url)).toString("base64");
					images.push(`data:${type.split(";")[0]};base64,${data}`);
					notes.push(`[adjuntó la imagen ${name}]`);
					continue;
				}
			} else if (
				(isTextFile(name, type) || isPdf(name, type)) &&
				size <= ATTACHMENTS.MAX_TEXT_BYTES
			) {
				const text = await fileText(name, await download(url), type);
				if (text) {
					files.push({ name, text });
					notes.push(`[adjuntó el archivo ${name}]`);
					continue;
				}
			}
		} catch (err) {
			console.error(`[ai] no se pudo leer el adjunto ${name}:`, err);
		}
		notes.push(`[adjuntó ${name}, pero no lo puedes abrir]`);
	}
	return { images, files, notes };
}

/**
 * El mensaje al que responde. Sin el intent de Message Content, Discord solo
 * entrega el texto de los del propio bot y de los que lo mencionan.
 */
async function repliedMessage(
	message: Message,
	client: UsingClient,
): Promise<Incoming["replyTo"]> {
	const ref = message.referencedMessage;
	if (!ref) return undefined;
	const fromBot = ref.author.id === client.me.id;
	const embeds = ref.embeds
		.map((embed) => [embed.title, embed.description].filter(Boolean).join("\n"))
		.filter(Boolean);
	const names = new Map(
		ref.mentions.map((user) => [user.id, user.globalName ?? user.username]),
	);
	const content = [await readable(client, ref.content, names), ...embeds]
		.join("\n")
		.trim();
	return {
		id: ref.id,
		fromBot,
		authorName: ref.author.globalName ?? ref.author.username,
		content: content.slice(0, MAX_REPLY_CHARS) || null,
	};
}

/** Nombre del canal, si es un hilo dónde está, y si es interno. */
export async function describeChannel(
	client: UsingClient,
	channelId: string,
	guildId: string,
	roles: readonly string[],
): Promise<Pick<Incoming, "channelName" | "thread" | "isPrivate">> {
	const nameOf = (channel: object | null) =>
		channel && "name" in channel && typeof channel.name === "string"
			? channel.name
			: "canal";
	const canView = await channelViewer(client, guildId, roles);
	const channel = await client.channels.fetch(channelId).catch(() => null);
	const channelName = nameOf(channel);
	if (!channel?.isThread()) {
		return {
			channelName: plainName(channelName),
			isPrivate: !(await canView(channelId)),
		};
	}
	const parent = await client.channels
		.fetch(channel.parentId)
		.catch(() => null);
	return {
		channelName,
		thread: {
			isForum: !!parent?.isForum(),
			parentName: plainName(nameOf(parent)),
		},
		isPrivate:
			channel.type === ChannelType.PrivateThread ||
			!(await canView(channel.parentId)),
	};
}

/** Pasa un mensaje de Discord al formato de la IA. */
export async function buildIncoming(
	message: Message,
	client: UsingClient,
): Promise<Incoming> {
	const roles = message.member?.roles.keys ?? [];
	const names = new Map(
		message.mentions.users.map((user) => [
			user.id,
			"displayName" in user ? user.displayName : user.username,
		]),
	);
	const [{ images, files, notes }, where] = await Promise.all([
		readAttachments(message),
		message.guildId
			? describeChannel(client, message.channelId, message.guildId, roles)
			: { channelName: "DM", isPrivate: true },
	]);
	return {
		id: message.id,
		channelId: message.channelId,
		...where,
		authorId: message.author.id,
		authorName:
			message.member?.displayName ??
			message.author.globalName ??
			message.author.username,
		authorRoles: roles,
		content: [await readable(client, message.content, names), ...notes]
			.filter(Boolean)
			.join("\n"),
		replyTo: await repliedMessage(message, client),
		isDm: !message.guildId,
		createdAt: new Date(message.createdTimestamp),
		images,
		files,
	};
}
