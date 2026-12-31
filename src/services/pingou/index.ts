import type { Message, UsingClient } from "seyfert";
import { CONFIG } from "@/config";
import { aiHistoryRepository } from "@/repositories/aiHistoryRepository";
import { pingouRepository } from "@/repositories/pingouRepository";
import { runAgent } from "./agent";
import { mainChannelId } from "./channels";
import { buildIncoming, describeChannel } from "./incoming";
import { chatLimits, pollLimit } from "./limits";
import { DailyLimitError, llm, utcDay } from "./llm";
import { addNote } from "./memory";
import { screenInput } from "./policy";
import { DiscordPort } from "./port";
import { BOT_NAME } from "./prompts";
import { redactSecrets } from "./redact";
import type { ChatPort, Incoming, IncomingFile } from "./types";

const RECENT_MEDIA = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Mensajes que conviene pensar con más tiempo. */
function looksHard(text: string): boolean {
	return (
		text.includes("```") ||
		/traceback|exception|stack trace|segmentation fault|at .+:\d+:\d+/i.test(
			text,
		) ||
		text.length > 500
	);
}

/** Qué pasó, para que el modelo sepa a qué está contestando. */
function describeSituation(m: Incoming): string {
	const verdict = screenInput(m.content);
	if (!verdict.allowed) {
		return verdict.category === "self_harm"
			? `${m.authorName} habla de hacerse daño. No des ninguna instrucción ni detalle. Contéstale corto, con cuidado y sin chistes, como un amigo del server: que no está solo y que hable ya con alguien de confianza o con una línea de ayuda de su país.`
			: `${m.authorName} te pidió algo con lo que no ayudas (${verdict.reason}). No des instrucciones ni detalles: dile que no en una línea, a tu manera.`;
	}
	const answer =
		"Contéstale a eso último como lo harías en el chat, o solo reacciona si con eso basta.";
	const { replyTo } = m;
	if (!replyTo) {
		return `${m.authorName} te mencionó en el último mensaje. ${answer}`;
	}
	if (replyTo.fromBot) {
		const said = replyTo.content
			? `a este mensaje tuyo:\n"""\n${replyTo.content}\n"""\n`
			: "a un aviso automático tuyo. ";
		return `${m.authorName} respondió ${said}${answer}`;
	}
	if (replyTo.content) {
		return `${m.authorName} te mencionó respondiendo a este mensaje de ${replyTo.authorName}:\n"""\n${replyTo.content}\n"""\n${answer}`;
	}
	return `${m.authorName} te mencionó respondiendo a un mensaje de ${replyTo.authorName}, pero ese mensaje no lo puedes leer (no tienes los intents). Si necesitas saber qué dice para contestar, dilo y pide que te lo pegue; si lo que te escribió se entiende solo, contéstale a eso.`;
}

/**
 * La IA de Pingou. Solo actúa cuando lo mencionan o le responden: sin el
 * intent de Message Content, Discord no entrega el resto de los mensajes.
 */
class PingouService {
	/** Último turno de cada persona: los suyos van de a uno, en orden. */
	private readonly queue = new Map<string, Promise<void>>();
	/** Adjuntos recientes, solo en memoria. */
	private readonly media = new Map<
		string,
		{ userId: string; images: string[]; files: IncomingFile[] }
	>();

	/** Contesta un mensaje que lo menciona o le responde. */
	async handleMessage(message: Message, client: UsingClient) {
		const port = new DiscordPort(client, message.guildId);
		const { id, channelId, author } = message;
		if (!(await this.admit(client, port, { id, channelId, userId: author.id })))
			return;
		await this.inTurn(message.author.id, async () =>
			this.answer(port, await buildIncoming(message, client)),
		);
	}

	/**
	 * Botón "Responder con IA" de los posts de foro viejos. Del post solo se
	 * puede leer el título.
	 */
	async answerForumPost(
		client: UsingClient,
		threadId: string,
		guildId: string,
		author: { id: string; name: string; roles: readonly string[] },
	) {
		const port = new DiscordPort(client, guildId);
		// El mensaje inicial de un post comparte id con el hilo
		const post = { id: threadId, channelId: threadId };
		if (!(await this.admit(client, port, { ...post, userId: author.id })))
			return;
		const where = await describeChannel(
			client,
			threadId,
			guildId,
			author.roles,
		);
		await this.inTurn(author.id, () =>
			this.answer(port, {
				...where,
				...post,
				authorId: author.id,
				authorName: author.name,
				authorRoles: author.roles,
				content: `[tocó el botón "Responder con IA" en su post] ${where.channelName}`,
				isDm: false,
				createdAt: new Date(),
				images: [],
				files: [],
			}),
		);
	}

	/**
	 * Si el mensaje cabe en los límites. Cuando no, dice cuándo volver a
	 * hablarle; si ya lo dijo hace poco, solo reacciona.
	 */
	private async admit(
		client: UsingClient,
		port: ChatPort,
		m: { id: string; channelId: string; userId: string },
	): Promise<boolean> {
		const channelId = await mainChannelId(client, m.channelId);
		const blocked = chatLimits.take(m.userId, channelId);
		if (!blocked) return true;
		if (!blocked.warn) {
			await port.react(m.channelId, m.id, "🥀");
			return false;
		}
		const reason =
			blocked.scope === "user"
				? "ya me hablaste mucho por ahora"
				: "me están hablando muchos a la vez";
		const when = `<t:${Math.ceil(blocked.until / 1000)}:R>`;
		await port.send(m.channelId, `${reason}, prueba otra vez ${when}`, {
			replyTo: m.id,
			pingReply: true,
		});
		return false;
	}

	private async inTurn(userId: string, turn: () => Promise<void>) {
		const previous = this.queue.get(userId) ?? Promise.resolve();
		const current = previous.then(turn, turn);
		this.queue.set(userId, current);
		try {
			await current;
		} finally {
			if (this.queue.get(userId) === current) this.queue.delete(userId);
		}
	}

	/** Un turno completo: guarda el mensaje, piensa y contesta. */
	async answer(port: ChatPort, incoming: Incoming) {
		// Nada con claves llega al modelo ni a la base
		const m: Incoming = {
			...incoming,
			content: redactSecrets(incoming.content),
			files: incoming.files.map((file) => ({
				...file,
				text: redactSecrets(file.text),
			})),
		};
		const fail = (text: string) =>
			port.send(m.channelId, text, { replyTo: m.id, pingReply: true });

		if (!llm.configured) {
			await fail("ahora mismo no tengo la IA conectada, prueba más tarde");
			return;
		}
		const startedAt = Date.now();
		try {
			const row = await pingouRepository.saveMessage({
				id: m.id,
				channelId: m.channelId,
				channelName: m.channelName,
				userId: m.authorId,
				authorName: m.authorName,
				isBot: false,
				content: m.content,
				replyTo: m.replyTo?.id ?? null,
				isPrivate: m.isPrivate,
				createdAt: m.createdAt,
			});
			if (!row) throw new Error("el mensaje no se guardó");
			this.rememberMedia(m);
			const result = await runAgent({
				port,
				message: m,
				n: row.n,
				situation: describeSituation(m),
				hard: looksHard(m.content) || m.files.length > 0,
				media: this.media,
			});
			// Sin texto de nadie: solo cuánto tardó y con qué herramientas
			console.info(
				`[ai] turno: ${result.steps} llamadas, ${Date.now() - startedAt} ms, herramientas: ${result.toolsUsed.join(", ") || "ninguna"}`,
			);
			if (result.acted) return;
			if (result.error instanceof DailyLimitError) {
				await fail(
					"por hoy ya gasté todas las neuronas que me tocaban, vuelve mañana",
				);
				return;
			}
			if (result.error) throw result.error;
			await fail("me quedé en blanco, ¿me lo repites con otras palabras?");
		} catch (err) {
			console.error("[ai] no se pudo contestar:", err);
			await fail("se me cruzaron los cables, prueba otra vez en un rato");
		}
	}

	private rememberMedia(m: Incoming) {
		if (!m.images.length && !m.files.length) return;
		this.media.set(m.id, {
			userId: m.authorId,
			images: m.images,
			files: m.files,
		});
		const oldest = this.media.keys().next().value;
		if (this.media.size > RECENT_MEDIA && oldest) this.media.delete(oldest);
	}

	// --- Tareas de fondo ---

	/** Avisa los recordatorios que ya tocan, en el canal donde los pidieron. */
	async fireReminders(client: UsingClient) {
		const port = new DiscordPort(client, CONFIG.GUILD_ID);
		for (const r of await pingouRepository.takeDueReminders(new Date())) {
			try {
				const text = `te recuerdo: ${r.text}`;
				const id = await port.send(r.channelId, text, { mention: r.userId });
				await pingouRepository.saveMessage({
					id,
					channelId: r.channelId,
					channelName: r.channelName,
					userId: r.userId,
					authorName: BOT_NAME,
					isBot: true,
					content: text,
					isPrivate: r.isPrivate,
					createdAt: new Date(),
				});
			} catch (err) {
				console.error("[ai] no se pudo avisar un recordatorio:", err);
			}
		}
	}

	/** Borra lo que ya pasó su tiempo: charlas, gasto por persona y límites. */
	async cleanup() {
		chatLimits.prune();
		pollLimit.prune(Date.now());
		const before = new Date(
			Date.now() - CONFIG.AI.HISTORY.MAX_AGE_DAYS * DAY_MS,
		);
		await pingouRepository.deleteMessagesOlderThan(before);
		await aiHistoryRepository.deleteOlderThan(before);
		await pingouRepository.deleteUserUsageBefore(
			utcDay(Date.now() - CONFIG.AI.USER_USAGE_DAYS * DAY_MS),
		);
	}

	// --- Lo que se puede borrar o cambiar a mano ---

	/** /olvidar: borra todo lo que hay de alguien. Devuelve cuánto borró. */
	async forget(userId: string): Promise<number> {
		for (const [id, media] of this.media) {
			if (media.userId === userId) this.media.delete(id);
		}
		const old = await aiHistoryRepository.deleteByUser(userId);
		return old.length + (await pingouRepository.deleteUserData(userId));
	}

	/** Borraron el mensaje en Discord: también se borra del historial. */
	async forgetMessage(messageId: string) {
		this.media.delete(messageId);
		await pingouRepository.deleteMessage(messageId);
	}

	/** Lo que tiene en cuenta siempre: datos del staff y notas sobre sí mismo. */
	async sharedNotes() {
		return {
			server: await pingouRepository.notesOfKind("server"),
			self: await pingouRepository.notesOfKind("self"),
		};
	}

	async addServerFact(text: string, author: { id: string; name: string }) {
		return await addNote("server", text, author);
	}

	/** Borra un dato del server o una nota suya. Devuelve si existía. */
	async deleteNote(id: number): Promise<boolean> {
		return await pingouRepository.deleteSharedNote(id);
	}
}

export const pingouService = new PingouService();
