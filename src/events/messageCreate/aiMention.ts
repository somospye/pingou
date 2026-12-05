import { ActionRow, Button, type Message, type UsingClient } from "seyfert";
import { ButtonStyle } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { shortId } from "@/core/ids";
import type { ReplyTarget } from "@/core/types";
import { CUSTOM_IDS } from "@/discord/customIds";
import { loadAttachments } from "@/utils/aiAttachments";
import { splitForDiscord, startTyping, withSingleSource } from "@/utils/aiReply";
import { commandMention } from "@/utils/commandMention";

const THINKING = "<:thonk:887124153445023765>";
const COOLDOWN_KEY = "ai-mention";
const COOLDOWN_SECONDS = 8;
const SHORT_WAIT_MS = 4_000;
const inProgress = new Set<string>();

const FORGET_REQUEST = new RegExp(
	[
		String.raw`\bolv[ií]da(r|te|lo|me|rlo)?\b.{0,40}\b(todo|esto|eso|nuestra|la conversaci[oó]n|el historial|lo anterior|de m[ií]|lo que (te )?(dije|hablamos|pregunt[eé]))`,
		String.raw`\bborr(a|á|ar|es|alo)(?=\s).{0,30}\b(nuestra|tu|mi) (conversaci[oó]n|historial|memoria|chat)\b`,
	].join("|"),
	"i",
);

export async function handleAiMention(message: Message, client: UsingClient): Promise<boolean> {
	if (!message.mentions.users.some((user) => user.id === client.me.id)) return false;

	const userId = message.author.id;
	const runtime = getRuntime();
	if (inProgress.has(userId)) {
		await message
			.reply({ content: `${THINKING} Dame un momento, todavía estoy con tu pregunta anterior` })
			.catch(() => {});
		return true;
	}

	const current = await runtime.services.rateLimit.getCooldown(userId, COOLDOWN_KEY);
	const remaining = current ? current.expiresAt.getTime() - runtime.clock.now().getTime() : 0;
	if (remaining >= SHORT_WAIT_MS) {
		await message
			.reply({
				content: `${THINKING} Dejame pensar, espera **${Math.ceil(remaining / 1000)} segundos**`,
			})
			.catch(() => {});
		return true;
	}

	inProgress.add(userId);
	try {
		if (remaining > 0) {
			const stopTyping = startTyping(client, message.channelId);
			await new Promise((resolve) => setTimeout(resolve, remaining));
			await stopTyping();
		}
		const usedAi = await answerMention(message, client);
		if (usedAi) {
			await runtime.services.rateLimit
				.setCooldown(userId, COOLDOWN_KEY, COOLDOWN_SECONDS)
				.catch(() => {});
		}
	} catch (error) {
		runtime.logger.error({ error }, "failed to handle AI mention");
	} finally {
		inProgress.delete(userId);
	}
	return true;
}

async function answerMention(message: Message, client: UsingClient): Promise<boolean> {
	const runtime = getRuntime();
	const userId = message.author.id;
	const reply = (content: string) =>
		message.reply({ content, allowed_mentions: { parse: [], replied_user: true } }).catch(() => {});

	const cleanContent = (message.content ?? "")
		.replaceAll(new RegExp(`<@!?${client.me.id}>`, "g"), "")
		.trim();
	const replyTo = getReplyContext(message);
	const hasAttachments = message.attachments.length > 0;

	if (!hasAttachments && FORGET_REQUEST.test(cleanContent)) {
		const forget = await commandMention(client, "olvidar");
		await reply(
			`Eso no lo puedo borrar yo. Usa ${forget} y confirma: ahí se borra tu historial conmigo.`,
		);
		return false;
	}
	if (!cleanContent && !hasAttachments && !replyTo) {
		await reply("¿En qué te ayudo?");
		return false;
	}

	const question =
		cleanContent ||
		(replyTo
			? "Responde o comenta el mensaje al que estoy respondiendo."
			: "Analiza los adjuntos.");
	const stopTyping = startTyping(client, message.channelId);

	const loaded = hasAttachments
		? await loadAttachments(
				message.attachments.map((attachment) => ({
					url: attachment.url,
					filename: attachment.filename,
					contentType: attachment.contentType,
					size: attachment.size,
				})),
			)
		: null;

	let researchAllowed = false;
	if (runtime.env.FEATURE_RESEARCH && cleanContent.length >= 4) {
		const slot = await runtime.services.rateLimit
			.claim(userId, "ai-research", CONFIG.AI.RESEARCH_PER_MINUTE, 60)
			.catch(() => ({ ok: true }) as const);
		researchAllowed = slot.ok;
	}

	const answer = await runtime.ai.ask({
		question,
		userId,
		channelId: message.channelId,
		guildId: message.guildId ?? null,
		replyTo,
		attachments: loaded ?? undefined,
		researchAllowed,
	});

	let text = answer.text;
	if (loaded?.skipped.length) {
		text += `\n\n-# No pude leer: ${loaded.skipped.join(", ")}`;
	}

	await stopTyping();
	const sourceUrls = answer.sources;
	let sourcesRow: ActionRow<Button> | undefined;
	if (sourceUrls.length >= 2) {
		const key = shortId(8);
		await runtime.memory.saveSources(key, sourceUrls).catch(() => {});
		sourcesRow = new ActionRow<Button>().setComponents([
			new Button()
				.setCustomId(CUSTOM_IDS.aiSources(key))
				.setLabel(`📚 Ver fuentes (${sourceUrls.length})`)
				.setStyle(ButtonStyle.Secondary),
		]);
	}

	const chunks = splitForDiscord(withSingleSource(text, sourceUrls));
	for (const [index, chunk] of chunks.entries()) {
		const last = index === chunks.length - 1;
		await message
			.reply({
				content: chunk,
				allowed_mentions: { parse: [], replied_user: index === 0 },
				...(last && sourcesRow ? { components: [sourcesRow] } : {}),
			})
			.catch(() => {});
	}
	return true;
}

function getReplyContext(message: Message): ReplyTarget | undefined {
	const reference = message.referencedMessage;
	if (!reference) return undefined;
	const content = (reference.content ?? "").trim();
	if (!content) return undefined;
	return {
		author: reference.author.bot ? "Pingou" : reference.author.username,
		content: content.slice(0, 1_500),
	};
}
