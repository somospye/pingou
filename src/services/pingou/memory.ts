import type { NoteKind } from "@/repositories/pingouRepository";
import { getChannel } from "./channels";
import { nowMs, type PingouContext } from "./settings";

const MAX_NOTES: Record<NoteKind, number> = { user: 8, self: 10, server: 50 };
const KEEP_RECENT = 40;
const SUMMARIZE_AFTER = 80;

/**
 * Notas que no sirven para nada después: que alguien preguntó algo o tuvo un
 * error puntual. Lo que vale es lo que la persona cuenta de sí misma.
 */
export const TRIVIAL_NOTE =
	/(?<!\p{L})(pregunt(ó|o|a|ando|aba|aron)|consult(ó|a|ando)|quer[ií]a saber|quiere saber|pidi[oó] ayuda|tuvo (un |una )?(error|problema|duda)|tiene (un |una )?(error|problema|duda))(?!\p{L})/iu;

function normalizeNote(text: string): string {
	return text
		.toLowerCase()
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
}

/**
 * Guarda una nota. Si `replaceId` existe la reemplaza; si es la misma que una
 * reciente, no suma. Se guardan como mucho MAX_NOTES por dueño. Devuelve el id.
 */
export async function addNote(
	ctx: PingouContext,
	kind: NoteKind,
	text: string,
	options: { ownerId?: string; ownerName?: string; private?: boolean; replaceId?: number } = {},
): Promise<number> {
	const at = nowMs(ctx);
	if (options.replaceId && (await ctx.repo.replaceNote(options.replaceId, kind, text, at))) {
		return options.replaceId;
	}
	const ownerId = options.ownerId ?? null;
	const normalized = normalizeNote(text);
	const same = (await ctx.repo.latestNotes(kind, ownerId, 30)).find(
		(note) => normalizeNote(note.text) === normalized,
	);
	if (same) return same.id;
	const id = await ctx.repo.insertNote({
		kind,
		ownerId,
		ownerName: options.ownerName ?? null,
		text,
		private: options.private ?? false,
		createdAt: at,
	});
	await ctx.repo.trimNotes(kind, ownerId, MAX_NOTES[kind]);
	return id;
}

/** Que no se meta en sus charlas ni guarde nada sobre esa persona. */
export async function setIgnored(
	ctx: PingouContext,
	userId: string,
	ignored: boolean,
): Promise<void> {
	await ctx.repo.setIgnored(userId, ignored, nowMs(ctx));
	if (ignored) await ctx.repo.deleteUserNotes(userId);
}

const summarizing = new Set<string>();

/**
 * Cuando el canal junta muchos mensajes sin resumir, resume los viejos y deja
 * completos solo los últimos KEEP_RECENT.
 */
export async function maybeSummarize(ctx: PingouContext, channelId: string): Promise<void> {
	if (summarizing.has(channelId)) return;
	const channel = await getChannel(ctx, channelId);
	const pending = await ctx.repo.messagesAfter(channelId, channel.summaryUpto);
	if (pending.length < SUMMARIZE_AFTER) return;
	const toSummarize = pending.slice(0, pending.length - KEEP_RECENT);
	const last = toSummarize.at(-1);
	if (!last) return;

	summarizing.add(channelId);
	try {
		const bot = ctx.settings.botName;
		const lines = toSummarize
			.map((m) => `${m.isBot ? bot : m.authorName}: ${m.content.slice(0, 300)}`)
			.join("\n");
		const result = await ctx.llm.completeJson<{ resumen?: string }>(
			"cheap",
			`Resumes conversaciones de un canal de Discord para que ${bot} (un bot del server) recuerde de qué se habló. Escribe en español, máximo 120 palabras: temas, quién dijo qué de importante, preguntas que quedaron abiertas. Sin opiniones. Devuelve JSON: {"resumen": "..."}`,
			`Resumen anterior:\n${channel.summary || "(nada)"}\n\nMensajes nuevos:\n${lines}`,
			500,
		);
		if (result?.resumen) {
			await ctx.repo.updateChannel(channelId, { summary: result.resumen, summaryUpto: last.n });
			ctx.logger.debug({ channelId, messages: toSummarize.length }, "channel summarized");
		}
	} finally {
		summarizing.delete(channelId);
	}
}
