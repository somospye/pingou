import { CONFIG } from "@/config";
import type { TimerHandle } from "@/core/clock";
import { screenInput } from "@/core/security/policy";
import { redactSecrets } from "@/core/security/redact";
import type { ChannelRow, MessageRow } from "@/repositories/pingouRepository";
import { addressedByMention, calledByName, threadRule, threadTurn } from "./addressing";
import { runAgent } from "./agent";
import { getChannel, levelOf, logEvent } from "./channels";
import { blockedBy, LAUGH, onlyReactions, scoreChannel, signals } from "./funnel";
import { chooseStyle, measureDue, recordIntervention, snippetOf, styleStats } from "./learning";
import { addNote, maybeSummarize } from "./memory";
import { describeBreaks, isAway } from "./presence";
import { maybeReflect, reflect } from "./reflection";
import { type Level, nowMs, type PingouContext } from "./settings";
import { sendAsBot } from "./tools";
import type { ChatPort, Incoming, IncomingFile, IncomingReaction } from "./types";

// Le hablan en segunda persona: "y tú?", "sabes...?", "qué opinas"
const SECOND_PERSON =
	/(?<!\p{L})(y t[uú]|t[uú]|te|ti|sabes|sab[eé]s|puedes|pod[eé]s|crees|cre[eé]s|opinas|opin[aá]s|piensas|pens[aá]s|eres|sos|tienes|ten[eé]s|conoces|recuerdas|viste|dijiste)(?!\p{L})/iu;

/** Mensajes que conviene pensar con más tiempo. */
export function looksHard(text: string): boolean {
	return (
		text.includes("```") ||
		/traceback|exception|stack trace|segmentation fault|at .+:\d+:\d+/i.test(text) ||
		text.length > 500
	);
}

const MAX_DIRECT_PER_MINUTE = 5;
/** Como mucho una pregunta al modelo cada tanto por canal sobre si meterse. */
const SCORE_GAP_MS = 10 * 60_000;
const RECENT_MEDIA = 30;
/** Cuánto sigue abierta una charla después de lo último que dijo el bot. */
const OPEN_TALK_MS = 30 * 60_000;
/** Lo que se sabe de un mensaje antes de abrir sus adjuntos. */
type Envelope = Pick<Incoming, "authorId" | "isDM" | "mentionsBot" | "replyToId" | "content">;
/** Tras un mensaje de alguien que usó /pingou ignorarme, no se mete en ese canal. */
const IGNORED_TALK_MS = 10 * 60_000;

/**
 * La IA de Pingou: lee los canales, decide si le hablan a él, contesta con el
 * agente, a veces se mete sola y aprende de cómo le fue. Los handlers de
 * Discord solo le pasan mensajes ya normalizados.
 */
export class PingouService {
	private port: ChatPort | null = null;
	private sweepTimer: TimerHandle | null = null;
	private readonly silenceTimers = new Map<string, TimerHandle>();
	private readonly channelQueue = new Map<string, Promise<unknown>>();
	// Imágenes y archivos recientes en memoria (no van a la base: pesan mucho)
	private readonly images = new Map<string, string[]>();
	private readonly files = new Map<string, IncomingFile[]>();
	// Nadie puede gastar el cupo del día spameando menciones
	private readonly directLog = new Map<string, number[]>();
	// Cuándo se preguntó por última vez si meterse en cada canal
	private readonly lastScored = new Map<string, number>();
	private readonly loadedChannels = new Set<string>();
	// Cuándo escribió en cada canal alguien que pidió que no lo lean (solo la hora)
	private readonly ignoredTalk = new Map<string, number>();

	constructor(private readonly ctx: PingouContext) {}

	/** La IA está configurada (hay clave del modelo). */
	get enabled(): boolean {
		return this.ctx.llm.configured;
	}

	/** Conecta la IA a Discord y arranca las tareas de fondo. */
	start(port: ChatPort): void {
		this.port = port;
		if (!this.enabled) return;
		void this.sweep();
		this.sweepTimer = this.ctx.clock.setInterval(
			() => void this.sweep(),
			CONFIG.AI.TIMING.SWEEP_MS,
		);
	}

	stop(): void {
		if (this.sweepTimer) this.ctx.clock.clearInterval(this.sweepTimer);
		this.sweepTimer = null;
		for (const timer of this.silenceTimers.values()) this.ctx.clock.clearTimeout(timer);
		this.silenceTimers.clear();
	}

	/** Espera a que terminen los turnos pendientes (para pruebas). */
	async idle(): Promise<void> {
		await Promise.all(this.channelQueue.values());
	}

	// --- Mensajes ---

	/**
	 * Quien usó /pingou ignorarme solo existe para el bot cuando le habla a él.
	 * Se pregunta antes de bajar adjuntos o transcribir audios.
	 */
	async mayRead(m: Envelope): Promise<boolean> {
		return (await this.speaksToBot(m)) || !(await this.ctx.repo.isIgnored(m.authorId));
	}

	/**
	 * Un audio solo sale a transcribirse si es para el bot o si él está en esa
	 * charla: los de los demás no se mandan a ningún lado.
	 */
	async mayTranscribe(channelId: string, m: Envelope): Promise<boolean> {
		if (await this.speaksToBot(m)) return true;
		const last = await this.ctx.repo.lastBotMessageAt(channelId);
		return !!last && nowMs(this.ctx) - last < OPEN_TALK_MS;
	}

	private async speaksToBot(m: Envelope): Promise<boolean> {
		if (m.isDM || m.mentionsBot || calledByName(m.content, this.ctx.settings.aliases)) return true;
		return !!m.replyToId && (await this.ctx.repo.getMessage(m.replyToId))?.isBot === true;
	}

	/** Pasa de largo un mensaje que no debe leer: no guarda ni quién ni qué dijo. */
	async passBy(channelId: string, authorId: string): Promise<void> {
		this.clearSilence(channelId);
		this.ignoredTalk.set(channelId, nowMs(this.ctx));
		const channel = await this.ctx.repo.findChannel(channelId);
		if (channel) await this.markAnswered(channel, authorId);
	}

	/** Si alguien más contestó el post, ya no hace falta la primera respuesta. */
	private async markAnswered(channel: ChannelRow, authorId: string): Promise<void> {
		if (channel.kind !== "forum" || channel.forumChecked) return;
		if (!channel.ownerId || authorId === channel.ownerId) return;
		await this.ctx.repo.updateChannel(channel.channelId, { forumChecked: true });
	}

	async handleMessage(incoming: Incoming): Promise<void> {
		const port = this.port;
		if (!port || !this.enabled) return;
		if (!(await this.mayRead(incoming))) {
			await this.passBy(incoming.channelId, incoming.authorId);
			return;
		}
		// Nada con claves llega al modelo ni a la base
		const m: Incoming = {
			...incoming,
			content: redactSecrets(incoming.content).text,
			files: incoming.files?.map((file) => ({ ...file, text: redactSecrets(file.text).text })),
		};
		const ctx = this.ctx;
		port.rememberGuild?.(m.channelId, m.guildId);
		const channel = await getChannel(ctx, m.channelId, m.channelName);
		if (m.thread && (channel.kind !== m.thread.kind || channel.ownerId !== m.thread.ownerId)) {
			await ctx.repo.updateChannel(m.channelId, {
				kind: m.thread.kind,
				parentName: m.thread.parentName,
				ownerId: m.thread.ownerId,
			});
			channel.kind = m.thread.kind;
			channel.ownerId = m.thread.ownerId;
		}
		this.rememberMedia(m);
		const replyToBot = m.replyToId
			? (await ctx.repo.getMessage(m.replyToId))?.isBot === true
			: false;
		// Si responde a otra persona o la menciona, le habla a ella, no al bot
		const aimedElsewhere = !!m.mentionsOthers || (!!m.replyToId && !replyToBot);
		const named = m.mentionsBot || calledByName(m.content, ctx.settings.aliases);

		await ctx.repo.saveMessage({
			id: m.id,
			channelId: m.channelId,
			channelName: m.channelName,
			authorId: m.authorId,
			authorName: m.authorName,
			isBot: false,
			content: m.content,
			replyTo: m.replyToId ?? null,
			mentionsBot: false,
			isDm: m.isDM,
			createdAt: m.createdAt,
		});

		// ¿Le hablan a él? Privado y respuestas a sus mensajes, siempre. Si lo
		// nombran, se mira si le hablan o solo hablan de él. En un hilo donde ya
		// participó, si el mensaje sigue la charla con él.
		// Un @ al bot, un DM o responderle es hablarle: no hace falta preguntar
		let direct = m.isDM || replyToBot || (m.mentionsBot && !m.mentionsOthers);
		let situation: string | undefined;
		if (!direct && named) {
			const rows = await ctx.repo.recentMessages(m.channelId, 12);
			const result = await addressedByMention(ctx, rows, m.id, m.mentionsBot);
			direct = result.addressed;
			ctx.logger.debug({ channelId: m.channelId, direct, how: result.how }, "pingou named");
		} else if (
			!direct &&
			!aimedElsewhere &&
			channel.kind !== "text" &&
			(await this.botInThread(m.channelId))
		) {
			const rows = await ctx.repo.recentMessages(m.channelId, 40);
			// Las reglas deciden casi siempre; el modelo solo los casos dudosos
			const rule = threadRule(rows, m, channel.ownerId);
			const turn =
				rule === "dudoso"
					? await threadTurn(ctx, await ctx.repo.firstMessage(m.channelId), rows, m.id)
					: rule;
			ctx.logger.debug({ channelId: m.channelId, turn, rule }, "pingou thread turn");
			if (turn === "conmigo") {
				direct = true;
				situation = `${m.authorName} sigue en el hilo la charla que tenía contigo (último mensaje), aunque no te nombró. Contéstale a eso último como lo harías en el chat.`;
			} else if (turn === "cierre") {
				direct = true;
				situation = `${m.authorName} agradece, dice que ya está resuelto o avisa que va a probar. Si te lo dice a ti, basta con reaccionar (🫡, 🔥 o 👍), sin escribir; si es con otra persona, quédate callado.`;
			}
		} else if (!direct && !aimedElsewhere && channel.kind === "text") {
			direct = await this.isFollowUp(m);
		}
		// Lo nombró pero no le hablaba a él: si pidió que no lo lea, no se queda nada
		if (!direct && (await ctx.repo.isIgnored(m.authorId))) {
			await this.forgetMessage(m.id);
			await this.passBy(m.channelId, m.authorId);
			return;
		}
		void maybeSummarize(ctx, m.channelId).catch(() => {});
		if (direct) await ctx.repo.markMentionsBot(m.id);
		await this.markAnswered(channel, m.authorId);

		if (direct && this.tooManyDirect(m.authorId)) {
			ctx.logger.info({ channelId: m.channelId }, "pingou ignoring mention flood");
			return;
		}
		if (direct) {
			this.clearSilence(m.channelId);
			await this.exclusive(m.channelId, () => this.answerDirect(port, m, replyToBot, situation));
			return;
		}
		this.scheduleEvaluation(port, m.channelId, m.channelName);
	}

	/**
	 * La primera vez que ve un canal desde que arrancó, guarda sus mensajes
	 * anteriores: así tiene contexto aunque se haya reiniciado y no es "el que
	 * no lee los hilos".
	 */
	async loadHistory(channelId: string, load: () => Promise<Incoming[]>): Promise<void> {
		if (!this.enabled || this.loadedChannels.has(channelId)) return;
		this.loadedChannels.add(channelId);
		let saved = 0;
		for (const m of await load().catch(() => [] as Incoming[])) {
			if (await this.ctx.repo.getMessage(m.id)) continue;
			const own = m.authorId === "bot";
			if (!own && !m.isDM && (await this.ctx.repo.isIgnored(m.authorId))) continue;
			await this.ctx.repo.saveMessage({
				id: m.id,
				channelId: m.channelId,
				channelName: m.channelName,
				authorId: m.authorId,
				authorName: m.authorName,
				isBot: own,
				content: redactSecrets(m.content).text,
				replyTo: m.replyToId ?? null,
				mentionsBot: false,
				isDm: m.isDM,
				createdAt: m.createdAt,
			});
			saved++;
		}
		if (saved) this.ctx.logger.debug({ channelId, saved }, "pingou loaded channel history");
	}

	async handleReaction(reaction: IncomingReaction): Promise<void> {
		if (await this.ctx.repo.isIgnored(reaction.userId)) return;
		await this.ctx.repo.addReaction({ ...reaction, createdAt: nowMs(this.ctx) });
	}

	async removeReaction(reaction: IncomingReaction): Promise<void> {
		await this.ctx.repo.removeReaction(reaction.messageId, reaction.userId, reaction.emoji);
	}

	/** Borraron el mensaje en Discord: también se borra lo que guardó. */
	async forgetMessage(messageId: string): Promise<void> {
		this.images.delete(messageId);
		this.files.delete(messageId);
		await this.ctx.repo.deleteMessage(messageId);
	}

	private rememberMedia(m: Incoming): void {
		const keep = <T>(map: Map<string, T[]>, items: T[] | undefined) => {
			if (!items?.length) return;
			map.set(m.id, items.slice(0, 3));
			while (map.size > RECENT_MEDIA) {
				const oldest = map.keys().next().value;
				if (oldest === undefined) break;
				map.delete(oldest);
			}
		};
		keep(this.images, m.images);
		keep(this.files, m.files);
	}

	private tooManyDirect(userId: string): boolean {
		const now = nowMs(this.ctx);
		const recent = (this.directLog.get(userId) ?? []).filter((at) => now - at < 60_000);
		recent.push(now);
		this.directLog.set(userId, recent);
		return recent.length > MAX_DIRECT_PER_MINUTE;
	}

	/** Un solo turno del agente a la vez por canal. */
	private exclusive<T>(channelId: string, fn: () => Promise<T>): Promise<T> {
		const prev = this.channelQueue.get(channelId) ?? Promise.resolve();
		const next = prev.then(fn, fn);
		this.channelQueue.set(
			channelId,
			next.catch(() => {}),
		);
		return next;
	}

	/** Ya habló en este hilo hace menos de 6 horas. */
	private async botInThread(channelId: string): Promise<boolean> {
		const last = await this.ctx.repo.lastBotMessageAt(channelId);
		return !!last && nowMs(this.ctx) - last < 6 * 3_600_000;
	}

	/**
	 * Sigue una charla con el bot sin nombrarlo: el bot le acaba de responder a
	 * esta persona y casi nadie habló desde entonces.
	 */
	private async isFollowUp(m: Incoming): Promise<boolean> {
		const now = nowMs(this.ctx);
		const recent = (await this.ctx.repo.recentMessages(m.channelId, 9)).filter(
			(r) => r.id !== m.id,
		);
		// Charla abierta: lo último del canal es suyo y fue hace menos de 30 min
		const last = recent.at(-1);
		if (last?.isBot && now - last.createdAt < OPEN_TALK_MS) {
			const before = recent
				.slice(0, -1)
				.filter((r) => !r.isBot)
				.slice(-4);
			if (before.some((r) => r.authorId === m.authorId)) return true;
			if (SECOND_PERSON.test(m.content) || m.content.includes("?")) return true;
		}
		// Dos mensajes seguidos: el anterior de la misma persona le hablaba al bot
		if (
			last &&
			!last.isBot &&
			last.authorId === m.authorId &&
			last.mentionsBot &&
			now - last.createdAt < 2 * 60_000
		) {
			return true;
		}
		const botIndex = recent.findLastIndex((r) => r.isBot);
		const bot = recent[botIndex];
		if (!bot || now - bot.createdAt > 3 * 60_000) return false;
		if (recent.length - botIndex - 1 > 2) return false;
		const target = bot.replyTo
			? (await this.ctx.repo.getMessage(bot.replyTo))?.authorId
			: recent
					.slice(0, botIndex)
					.reverse()
					.find((r) => !r.isBot && r.mentionsBot)?.authorId;
		return target === m.authorId;
	}

	/** Le hablaron: responde siempre (aunque puede decidir solo reaccionar). */
	private async answerDirect(
		port: ChatPort,
		m: Incoming,
		replyToBot: boolean,
		forced?: string,
	): Promise<void> {
		const ctx = this.ctx;
		const recent = await ctx.repo.recentMessages(m.channelId, 10);
		// Si en un turno anterior ya vio este mensaje y habló después, no repite
		const saved = recent.find((r) => r.id === m.id);
		const lastBot = recent.findLast((r) => r.isBot);
		if (saved && lastBot && lastBot.n > saved.n) return;

		const botIndex = recent.findLastIndex((r) => r.isBot);
		const wasTalking =
			recent
				.slice(0, Math.max(botIndex, 0))
				.filter((r) => !r.isBot)
				.slice(-4)
				.some((r) => r.authorId === m.authorId) ||
			// "@pingou" y la pregunta en el mensaje siguiente
			recent
				.slice(botIndex + 1)
				.some((r) => r.id !== m.id && r.authorId === m.authorId && r.mentionsBot);
		const named =
			m.isDM || replyToBot || m.mentionsBot || calledByName(m.content, ctx.settings.aliases);
		const reason = m.isDM
			? `${m.authorName} te escribió por privado.`
			: replyToBot
				? `${m.authorName} respondió a un mensaje tuyo (el último de la conversación).`
				: named
					? `${m.authorName} te habló directamente en el último mensaje.`
					: wasTalking
						? `${m.authorName} sigue la charla que tenía contigo (último mensaje), aunque no te nombró.`
						: null;
		let situation =
			forced ??
			(reason
				? `${reason} Contéstale a eso último como lo harías en el chat, o solo reacciona si con eso basta.`
				: `${m.authorName} escribió justo después de tu último mensaje, sin nombrarte: puede ser para ti o para todos. Si es una pregunta que sabes responder o algo dirigido a ti, contesta; si es charla con el grupo y no tienes nada que aportar, quédate callado.`);
		// Pedidos con los que nunca ayuda: el modelo contesta en una línea, a su manera
		const verdict = screenInput(m.content);
		if (!verdict.allowed) {
			ctx.logger.info(
				{ channelId: m.channelId, category: verdict.category },
				"pingou policy refusal",
			);
			situation =
				verdict.category === "self_harm"
					? `${m.authorName} habla de hacerse daño. No des ninguna instrucción ni detalle. Contéstale corto, con cuidado y sin chistes, como un amigo del server: que no está solo y que hable ya con alguien de confianza o con una línea de ayuda de su país.`
					: `${m.authorName} te pidió algo con lo que no ayudas (${verdict.reason}). No des instrucciones ni detalles: dile que no en una línea, a tu manera.`;
		}

		const rows = await ctx.repo.recentMessages(m.channelId, 10);
		const startedAt = nowMs(ctx);
		const result = await runAgent(ctx, {
			port,
			channelId: m.channelId,
			channelName: m.channelName,
			isDM: m.isDM,
			situation,
			hard: looksHard(m.content) || !!m.files?.length,
			images: this.images,
			files: this.files,
		});
		// Sin texto de nadie: solo qué hizo, cuánto tardó y con qué herramientas
		ctx.logger.info(
			{
				channelId: m.channelId,
				action: result.action,
				steps: result.steps,
				tools: result.toolsUsed,
				ms: nowMs(ctx) - startedAt,
			},
			"pingou answered",
		);
		if (result.action !== "silence") {
			await ctx.repo.updateChannel(m.channelId, { lastSpokeAt: nowMs(ctx) });
		}
		// Reaccionar a un "gracias" es lo natural y que nadie siga es lo esperado:
		// medirlo solo le enseñaría a contestar con texto a todo
		if (result.action === "reaction") return;
		await recordIntervention(ctx, {
			channelId: m.channelId,
			trigger: "mencion",
			action: result.action,
			model: result.model,
			botMessageIds: result.sentIds,
			targetMessageId: result.reactedTo ?? m.id,
			snippet: snippetOf(rows, ctx.settings.botName),
		});
	}

	// --- Meterse sin que lo llamen ---

	private clearSilence(channelId: string): void {
		const timer = this.silenceTimers.get(channelId);
		if (timer) this.ctx.clock.clearTimeout(timer);
		this.silenceTimers.delete(channelId);
	}

	/** Capa 2: cada mensaje reinicia la espera; evalúa cuando el canal se calla. */
	private scheduleEvaluation(port: ChatPort, channelId: string, channelName: string): void {
		if (!port.canReadAll) return;
		this.clearSilence(channelId);
		this.silenceTimers.set(
			channelId,
			this.ctx.clock.setTimeout(() => {
				this.silenceTimers.delete(channelId);
				void this.exclusive(channelId, () => this.evaluate(port, channelId, channelName)).catch(
					(error: unknown) =>
						this.ctx.logger.error({ error, channelId }, "pingou spontaneous evaluation failed"),
				);
			}, CONFIG.AI.TIMING.SILENCE_MS),
		);
	}

	/** Evalúa si meterse en el canal ahora. Público para pruebas. */
	async evaluate(port: ChatPort, channelId: string, channelName: string): Promise<void> {
		const ctx = this.ctx;
		const channel = await getChannel(ctx, channelId);
		const rows = await ctx.repo.recentMessages(channelId, 15);
		const blocked = await blockedBy(ctx, channel, rows);
		if (blocked) {
			ctx.logger.debug({ channelId, blocked }, "pingou funnel blocked");
			return;
		}
		// Si alguien de la charla reciente pidió que no se meta, no se mete
		const ignoredAt = this.ignoredTalk.get(channelId);
		if (ignoredAt !== undefined && nowMs(ctx) - ignoredAt < IGNORED_TALK_MS) return;
		for (const m of rows.filter((r) => !r.isBot).slice(-3)) {
			if (await ctx.repo.isIgnored(m.authorId)) return;
		}
		// Si todavía no le toca hablar, como mucho reacciona a algo
		const limited = await onlyReactions(ctx, channel);
		if (limited && !limited.canReact) return;
		const lastRow = rows.at(-1);
		if (lastRow) await ctx.repo.updateChannel(channelId, { lastEvalN: lastRow.n });
		// Solo se gasta una llamada si hay algo que valga la pena (una pregunta,
		// alguien trabado, un error, un link, lo nombran o, para reaccionar, risas)
		// y como mucho una vez cada SCORE_GAP_MS por canal
		const worthIt = limited
			? rows.slice(-2).some((row) => LAUGH.test(row.content))
			: signals(rows, ctx.settings.botName).length > 0;
		const now = nowMs(ctx);
		if (!worthIt || now - (this.lastScored.get(channelId) ?? 0) < SCORE_GAP_MS) return;
		this.lastScored.set(channelId, now);

		const score = await scoreChannel(ctx, channel, rows, !!limited);
		if (!score) return;
		// A veces prueba con un umbral más bajo para ver si lo reciben bien
		const lowerThreshold = !limited && ctx.random() < CONFIG.AI.EXPLORATION;
		const threshold = limited
			? CONFIG.AI.REACT_THRESHOLD
			: channel.threshold - (lowerThreshold ? 1 : 0);
		const passes = score.puntaje >= threshold;
		ctx.logger.debug({ channelId, score: score.puntaje, threshold, passes }, "pingou funnel score");
		if (!passes) return;

		const { style, explored } = limited
			? { style: "reaccion", explored: false }
			: await chooseStyle(ctx, channelId, score.puntaje);
		const base = {
			channelId,
			trigger: "espontaneo" as const,
			style,
			score: score.puntaje,
			threshold,
			explored: explored || lowerThreshold,
			snippet: snippetOf(rows, ctx.settings.botName),
		};

		if (style === "reaccion") {
			const target = rows.filter((m) => !m.isBot).at(-1);
			if (!target) return;
			// El filtro puede devolver "KEKW" sin los dos puntos
			const emoji = /^\w{2,32}$/.test(score.emoji) ? `:${score.emoji}:` : score.emoji;
			try {
				await port.react(channelId, target.id, emoji);
			} catch {
				return;
			}
			await recordIntervention(ctx, {
				...base,
				action: "reaction",
				model: "filtro",
				targetMessageId: target.id,
			});
			// Una reacción no reinicia el cooldown de los mensajes
			if (!limited) await ctx.repo.updateChannel(channelId, { lastSpokeAt: nowMs(ctx) });
			return;
		}

		const result = await runAgent(ctx, {
			port,
			channelId,
			channelName,
			isDM: false,
			situation: `Nadie te llamó: el canal se quedó en silencio y parece que podrías aportar algo (tema: ${score.tema}${score.aporte ? `; idea: ${score.aporte}` : ""}). Métete solo si de verdad suma; si no, quédate callado.`,
			styleHint: CONFIG.AI.STYLES[style],
			images: this.images,
			files: this.files,
		});
		await recordIntervention(ctx, {
			...base,
			action: result.action,
			model: result.model,
			botMessageIds: result.sentIds,
			targetMessageId: result.reactedTo,
		});
		// Aunque se quede callado cuenta como turno, para no evaluar en bucle
		await ctx.repo.updateChannel(channelId, { lastSpokeAt: nowMs(ctx) });
	}

	// --- Tareas de fondo ---

	/** Recordatorios que ya tocan: avisa a la persona en el canal donde lo pidió. */
	async fireReminders(port: ChatPort): Promise<void> {
		const ctx = this.ctx;
		for (const reminder of await ctx.repo.takeDueReminders(nowMs(ctx))) {
			try {
				await sendAsBot(
					ctx,
					port,
					{
						channelId: reminder.channelId,
						channelName: reminder.channelName ?? "canal",
						isDM: false,
					},
					`te recuerdo: ${reminder.text}`,
					undefined,
					reminder.userId,
				);
			} catch (error) {
				ctx.logger.error({ error, reminder: reminder.id }, "pingou reminder failed");
			}
		}
	}

	/**
	 * Posts del foro sin respuesta: pasados AI_FORUM_REPLY_MIN minutos sin que
	 * nadie conteste, lee el post entero y responde solo si puede ayudar.
	 */
	async checkForums(port: ChatPort): Promise<void> {
		const ctx = this.ctx;
		const minutes = ctx.settings.forumReplyMin;
		if (!minutes || !port.canReadAll) return;
		if (isAway(ctx.clock.now(), ctx.settings.timeZone, ctx.settings.awayBreaks)) return;
		if ((await ctx.llm.budgetUsed()) >= 0.8) return;
		const now = nowMs(ctx);
		for (const post of await ctx.repo.forumPostsToCheck(now)) {
			const messages = await ctx.repo.channelMessages(post.channelId);
			const first = messages[0];
			if (!first) continue;
			const age = now - first.createdAt;
			if (age < minutes * 60_000) continue;
			const owner = post.ownerId ?? first.authorId;
			await ctx.repo.updateChannel(post.channelId, { forumChecked: true });
			// Viejo, ya contestado o ya habló: no hace falta
			if (age > 24 * 3_600_000 || messages.some((r) => r.isBot || r.authorId !== owner)) continue;
			await this.exclusive(post.channelId, () =>
				this.answerForumPost(port, post, messages, Math.round(age / 60_000)),
			);
		}
	}

	/**
	 * Post nuevo en un foro de ayuda: lee el título, el mensaje, las imágenes
	 * y los archivos, investiga y responde como experto, en un solo mensaje.
	 */
	async answerNewPost(post: Incoming, title: string): Promise<void> {
		const port = this.port;
		if (!port || !this.enabled) return;
		const ctx = this.ctx;
		if (await ctx.repo.isIgnored(post.authorId)) return;
		const m: Incoming = {
			...post,
			content: redactSecrets(post.content).text,
			files: post.files?.map((file) => ({ ...file, text: redactSecrets(file.text).text })),
		};
		port.rememberGuild?.(m.channelId, m.guildId);
		await getChannel(ctx, m.channelId, title);
		await ctx.repo.updateChannel(m.channelId, {
			kind: "forum",
			parentName: m.thread?.parentName ?? null,
			ownerId: m.thread?.ownerId ?? m.authorId,
			// Ya lo contesta ahora: la revisión de posts sin respuesta no hace falta
			forumChecked: true,
		});
		this.rememberMedia(m);
		await ctx.repo.saveMessage({
			id: m.id,
			channelId: m.channelId,
			channelName: title,
			authorId: m.authorId,
			authorName: m.authorName,
			isBot: false,
			content: m.content,
			replyTo: null,
			mentionsBot: true,
			isDm: false,
			createdAt: m.createdAt,
		});
		await this.exclusive(m.channelId, async () => {
			const startedAt = nowMs(ctx);
			const result = await runAgent(ctx, {
				port,
				channelId: m.channelId,
				channelName: title,
				isDM: false,
				expert: true,
				situation: `${m.authorName} acaba de abrir este post en el foro de ayuda con el título «${title}». Lee el título, el mensaje y los adjuntos (imágenes y archivos) y respóndele como experto: investiga lo que haga falta antes de afirmar algo y contesta en un solo mensaje, corto pero específico. Solo quédate callado si de verdad no hay ninguna pregunta ni problema que resolver.`,
				images: this.images,
				files: this.files,
			});
			ctx.logger.info(
				{
					channelId: m.channelId,
					action: result.action,
					steps: result.steps,
					tools: result.toolsUsed,
					ms: nowMs(ctx) - startedAt,
				},
				"pingou answered forum post",
			);
			await recordIntervention(ctx, {
				channelId: m.channelId,
				trigger: "mencion",
				style: "foro",
				action: result.action,
				model: result.model,
				botMessageIds: result.sentIds,
				targetMessageId: result.reactedTo ?? m.id,
				snippet: `${m.authorName}: ${title} ${m.content}`.slice(0, 600),
			});
		});
	}

	private async answerForumPost(
		port: ChatPort,
		post: ChannelRow,
		messages: MessageRow[],
		minutes: number,
	): Promise<void> {
		const ctx = this.ctx;
		const result = await runAgent(ctx, {
			port,
			channelId: post.channelId,
			channelName: post.name ?? "post",
			isDM: false,
			situation: `Es un post del foro que nadie contestó en ${minutes} minutos. Léelo entero (la pregunta está en el primer mensaje). Si puedes ayudar de verdad, contesta directo a lo que pregunta; si no sabes o no te toca, quédate callado.`,
			hard: messages.some((r) => looksHard(r.content)),
			images: this.images,
			files: this.files,
		});
		await recordIntervention(ctx, {
			channelId: post.channelId,
			trigger: "espontaneo",
			style: "foro",
			score: 0,
			threshold: 0,
			explored: false,
			snippet: snippetOf(messages, ctx.settings.botName),
			action: result.action,
			model: result.model,
			botMessageIds: result.sentIds,
			targetMessageId: result.reactedTo,
		});
		if (result.action !== "silence") {
			await ctx.repo.updateChannel(post.channelId, { lastSpokeAt: nowMs(ctx) });
		}
	}

	/** Borra lo que pasó la retención (mensajes, reacciones y trozos de charla). */
	async applyRetention(): Promise<number> {
		const before = nowMs(this.ctx) - this.ctx.settings.retentionDays * 86_400_000;
		return this.ctx.repo.deleteOlderThan(before);
	}

	/** Una vuelta de las tareas de fondo. Público para pruebas. */
	async sweep(): Promise<void> {
		const port = this.port;
		if (!port) return;
		try {
			await this.fireReminders(port);
			await this.checkForums(port);
			await measureDue(this.ctx);
			await maybeReflect(this.ctx);
		} catch (error) {
			this.ctx.logger.error({ error }, "pingou background task failed");
		}
	}

	// --- Comandos ---

	async status(channelId: string): Promise<string> {
		const ctx = this.ctx;
		const tz = ctx.settings.timeZone;
		const c = await getChannel(ctx, channelId);
		const now = nowMs(ctx);
		const lines: string[] = [];
		const muted =
			c.mutedUntil > now
				? ` · callado hasta las ${new Date(c.mutedUntil).toLocaleTimeString("es", { timeZone: tz, hour: "2-digit", minute: "2-digit" })}`
				: "";
		lines.push(
			`**#${c.name ?? "este canal"}** · nivel ${levelOf(c)} · se mete con puntaje ${c.threshold}/10 o más · espera ${c.cooldownMin} min entre intervenciones · máximo ${c.maxPerHour} por hora${c.excluded ? " · excluido (no se mete solo)" : ""}${muted}`,
		);
		const measured = await ctx.repo.measuredSummary(channelId);
		if (measured.n) {
			lines.push(`Intervenciones medidas aquí: ${measured.n}, promedio ${measured.avg.toFixed(1)}`);
			const stats = (await styleStats(ctx, channelId))
				.map(
					(s) =>
						`${s.style} ${s.n ? `${s.avg >= 0 ? "+" : ""}${s.avg.toFixed(1)} (${s.n})` : "sin probar"}`,
				)
				.join(" · ");
			lines.push(`Estilos cuando se mete solo: ${stats}`);
		} else {
			lines.push("Todavía no midió ninguna intervención en este canal.");
		}
		const lessons = (await ctx.repo.activeLessons()).filter(
			(l) => l.scope !== "channel" || l.targetId === channelId,
		);
		lines.push(
			lessons.length
				? `Lecciones:\n${lessons.map((l) => `- ${l.targetName ? `(${l.targetName}) ` : ""}${l.text}`).join("\n")}`
				: "Lecciones: todavía ninguna (reflexiona cada pocas intervenciones medidas).",
		);
		const self = await ctx.repo.notesOfKind("self");
		if (self.length)
			lines.push(`Notas sobre sí mismo:\n${self.map((n) => `- ${n.text}`).join("\n")}`);
		const events = await ctx.repo.recentEvents(channelId, 5);
		if (events.length) lines.push(`Últimos cambios:\n${events.map((e) => `- ${e}`).join("\n")}`);
		const away = isAway(ctx.clock.now(), tz, ctx.settings.awayBreaks);
		if (ctx.settings.awayBreaks) {
			lines.push(
				`Ratos de ausente hoy: ${describeBreaks(ctx.clock.now(), tz)}${away ? " (ahora está ausente)" : ""}`,
			);
		}
		const calls = await ctx.llm.callsToday();
		lines.push(
			`-# ${calls} llamadas hoy (${Math.round((await ctx.llm.budgetUsed()) * 100)}% del límite diario)`,
		);
		return lines.join("\n");
	}

	async forget(scope: "canal" | "todo" | "yo", channelId: string, userId: string): Promise<string> {
		const ctx = this.ctx;
		if (scope === "yo") {
			const { notes, messages } = await this.forgetUser(userId);
			return notes || messages
				? `Listo, borré ${notes} nota(s) sobre ti y ${messages} mensaje(s) tuyos que tenía guardados.`
				: "No tenía nada guardado sobre ti.";
		}
		const level = CONFIG.AI.LEVELS[CONFIG.AI.DEFAULT_LEVEL];
		const reset = {
			level: CONFIG.AI.DEFAULT_LEVEL,
			threshold: level.threshold,
			cooldownMin: level.cooldownMin,
			maxPerHour: level.maxPerHour,
		};
		if (scope === "canal") {
			await ctx.repo.forgetChannel(channelId);
			await getChannel(ctx, channelId);
			await ctx.repo.updateChannel(channelId, reset);
			return "Olvidé lo que aprendí en este canal y volví a los valores por defecto.";
		}
		await ctx.repo.forgetLearning();
		await ctx.repo.resetAllChannels(reset);
		return "Olvidé todo lo que aprendí. Las notas sobre la gente y los datos del server siguen.";
	}

	async mute(channelId: string, minutes: number): Promise<string> {
		const ctx = this.ctx;
		const channel = await getChannel(ctx, channelId);
		await ctx.repo.updateChannel(channelId, { mutedUntil: nowMs(ctx) + minutes * 60_000 });
		await ctx.repo.markLastMuted(channelId);
		this.clearSilence(channelId);
		await logEvent(ctx, channelId, `lo mandaron a callar ${minutes} min en #${channel.name}`);
		return `ok, me callo ${minutes} min`;
	}

	async setLevel(channelId: string, level: Level): Promise<string> {
		const l = CONFIG.AI.LEVELS[level];
		await getChannel(this.ctx, channelId);
		await this.ctx.repo.updateChannel(channelId, {
			level,
			threshold: l.threshold,
			cooldownMin: l.cooldownMin,
			maxPerHour: l.maxPerHour,
		});
		return `Nivel ${level}: se mete con puntaje ${l.threshold}/10, espera ${l.cooldownMin} min y como mucho ${l.maxPerHour} vez/veces por hora. Desde aquí lo sigue ajustando solo.`;
	}

	async describe(channelId: string, description: string): Promise<string> {
		await getChannel(this.ctx, channelId);
		await this.ctx.repo.updateChannel(channelId, { description });
		return `Anotado: este canal es para "${description}".`;
	}

	async exclude(channelId: string, excluded: boolean): Promise<string> {
		await getChannel(this.ctx, channelId);
		await this.ctx.repo.updateChannel(channelId, { excluded });
		return excluded
			? "No me meto solo en este canal (sigo respondiendo si me hablan)."
			: "Vuelvo a meterme en este canal cuando valga la pena.";
	}

	/** Borra sus notas y sus mensajes, también las imágenes y archivos en memoria. */
	private async forgetUser(userId: string): Promise<{ notes: number; messages: number }> {
		const notes = await this.ctx.repo.deleteUserNotes(userId);
		const deleted = await this.ctx.repo.deleteUserMessages(userId);
		for (const id of deleted) {
			this.images.delete(id);
			this.files.delete(id);
		}
		return { notes, messages: deleted.length };
	}

	async ignoreUser(userId: string, ignored: boolean): Promise<string> {
		await this.ctx.repo.setIgnored(userId, ignored, nowMs(this.ctx));
		if (ignored) await this.forgetUser(userId);
		return ignored
			? "Listo: no me meto en tus charlas, borré lo que tenía guardado de ti y ya no guardo lo que escribas. Si me hablas, te respondo igual y solo guardo eso."
			: "Ok, vuelvo a participar en tus charlas como con los demás.";
	}

	async addFact(text: string): Promise<string> {
		await addNote(this.ctx, "server", text);
		return "Dato guardado. Lo tengo en cuenta siempre.";
	}

	reflect(): Promise<string> {
		return reflect(this.ctx);
	}
}
