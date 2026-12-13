import { CONFIG } from "@/config";
import type { ChannelRow, MessageRow } from "@/repositories/pingouRepository";
import { isAway } from "./presence";
import { nowMs, type PingouContext } from "./settings";

/**
 * Cuándo se mete solo en una charla. Capa 1: reglas gratis. Capa 2: espera
 * a que el canal se calle (en el motor). Capa 3: el modelo puntúa si vale la
 * pena. Capa 4: el agente decide qué decir (o se calla).
 */

/** Capa 1: el motivo por el que NO debe meterse, o null si puede evaluar. */
export async function blockedBy(
	ctx: PingouContext,
	channel: ChannelRow,
	rows: MessageRow[],
): Promise<string | null> {
	const now = nowMs(ctx);
	const last = rows.at(-1);
	if (!last || last.isBot) return "el último mensaje es suyo";
	if (last.n <= channel.lastEvalN) return "no hay mensajes nuevos";
	if (channel.excluded) return "canal excluido";
	if (channel.mutedUntil > now) return "lo mandaron a callar";
	if (isAway(ctx.clock.now(), ctx.settings.timeZone, ctx.settings.awayBreaks)) {
		return "está ausente un rato";
	}
	const since = now - CONFIG.AI.TIMING.ACTIVE_WINDOW_MS;
	const people = new Set(
		rows.filter((m) => !m.isBot && m.createdAt > since).map((m) => m.authorId),
	);
	if (people.size < CONFIG.AI.MIN_PEOPLE) return `solo ${people.size} persona(s) activa(s)`;
	if ((await ctx.llm.budgetUsed()) >= 0.8) return "presupuesto del día casi agotado";
	return null;
}

// Mientras no le toca hablar, como mucho una reacción cada 10 minutos
const REACT_GAP_MS = 10 * 60_000;
// Después de contestarle a alguien, no se mete solo en otra charla enseguida
const AFTER_DIRECT_MS = 3 * 60_000;

/**
 * Si todavía no le toca hablar (cooldown o máximo por hora) devuelve el
 * motivo. En ese caso solo puede reaccionar, y no más de una vez cada 10 min.
 */
export async function onlyReactions(
	ctx: PingouContext,
	channel: ChannelRow,
): Promise<{ reason: string; canReact: boolean } | null> {
	const now = nowMs(ctx);
	let reason: string | null = null;
	// El cooldown cuenta desde la última vez que se metió solo: contestar cuando
	// le hablan no lo gasta. Solo pide un respiro corto después de contestar.
	const lastSpontaneous = await ctx.repo.lastInterventionAt(channel.channelId, {
		trigger: "espontaneo",
		action: "message",
	});
	if (now - lastSpontaneous < channel.cooldownMin * 60_000) reason = "todavía en cooldown";
	else if (now - channel.lastSpokeAt < AFTER_DIRECT_MS) reason = "acaba de contestarle a alguien";
	const lastHour = await ctx.repo.spontaneousMessagesSince(channel.channelId, now - 3_600_000);
	if (lastHour >= channel.maxPerHour) reason = "ya habló mucho esta hora";
	if (!reason) return null;
	const lastReaction = await ctx.repo.lastInterventionAt(channel.channelId, { action: "reaction" });
	return { reason, canReact: now - lastReaction > REACT_GAP_MS };
}

/** Alguien se está riendo: lo único que justifica una reacción sin que lo llamen. */
export const LAUGH = /j[aeij]{3,}|\bxd+\b|kekw|lol|😂|🤣|💀/i;

// Señales que hacen más probable que valga la pena meterse
export function signals(rows: MessageRow[], botName: string): string[] {
	const text = rows
		.slice(-6)
		.map((m) => m.content)
		.join("\n");
	const found: string[] = [];
	if (/\?/.test(text)) found.push("hay una pregunta");
	if (/alguien sabe|alguien (me )?ayuda|c[oó]mo (hago|se hace)|no me (sale|funciona)/i.test(text))
		found.push("alguien pide ayuda");
	if (/error|exception|traceback|undefined|null pointer|segfault|no funciona/i.test(text))
		found.push("mencionan un error");
	if (/https?:\/\//.test(text)) found.push("pasaron un link");
	if (text.toLowerCase().includes(botName.toLowerCase())) found.push(`nombran a ${botName}`);
	return found;
}

export interface Score {
	puntaje: number;
	tema: string;
	emoji: string;
	aporte: string;
}

function reactSystem(bot: string): string {
	return `${bot}, el pingüino bot de un server de Discord, habló hace poco, así que ahora solo podría reaccionar con un emoji al último mensaje, como haría cualquiera del grupo.

Puntúa de 0 a 10 cuánto encaja una reacción:
- 8-10: un chiste bueno, una buena noticia, un logro, algo muy gracioso o con lo que es fácil identificarse.
- 4-7: algo simpático pero normal.
- 0-3: un mensaje cualquiera, una pregunta, un tema serio o triste, una discusión.

Devuelve solo JSON: {"puntaje": número, "tema": "de qué hablan, 2 a 5 palabras", "emoji": "el emoji que pondría"}`;
}

function speakSystem(bot: string): string {
	return `Decides si ${bot} debería meterse en una conversación de Discord sin que nadie lo llame. ${bot} es el pingüino bot del server: sabe de programación, tiene humor y habla como uno más, pero no quiere ser pesado.

Puntúa de 0 a 10 cuánto aportaría que diga algo AHORA:
- 9-10: alguien hizo una pregunta o está trabado con un error y nadie le respondió bien, o están hablando de ${bot}.
- 7-8: tiene algo concreto que aportar: un dato útil, corregir algo importante que está mal, o un chiste que encaja muy bien.
- 4-6: charla normal que va bien sola.
- 0-3: charla privada entre dos, tema serio o personal, discusión tensa, ya le respondieron a quien preguntó, o ${bot} habló hace poco.

Antes de puntuar alto, piensa qué diría ${bot} exactamente. Si no se te ocurre algo concreto que nadie haya dicho ya (una respuesta, un dato, una corrección, un chiste que de verdad encaja), el puntaje es 6 o menos. Charlar por charlar no cuenta.

Devuelve solo JSON: {"puntaje": número, "tema": "de qué hablan, 2 a 5 palabras", "aporte": "qué diría ${bot}, en menos de 12 palabras, o vacío si nada", "emoji": "un emoji que serviría como reacción al último mensaje"}`;
}

/** Capa 3: el modelo puntúa de 0 a 10 si vale la pena meterse ahora. */
export async function scoreChannel(
	ctx: PingouContext,
	channel: ChannelRow,
	rows: MessageRow[],
	reactOnly = false,
): Promise<Score | null> {
	const bot = ctx.settings.botName;
	const lines = rows
		.map((m) => `${m.isBot ? `${bot} (el bot)` : m.authorName}: ${m.content.slice(0, 300)}`)
		.join("\n");
	const minutesAgo = channel.lastSpokeAt
		? Math.round((nowMs(ctx) - channel.lastSpokeAt) / 60_000)
		: null;
	const lessons = (await ctx.repo.activeLessons())
		.filter((l) => l.scope === "global" || l.targetId === channel.channelId)
		.map((l) => `- ${l.text}`)
		.join("\n");
	const found = signals(rows, bot);
	const user = [
		`Canal: #${channel.name}${channel.description ? ` (${channel.description})` : ""}`,
		minutesAgo !== null ? `${bot} habló por última vez aquí hace ${minutesAgo} min.` : "",
		lessons ? `Lo que ${bot} aprendió de este server:\n${lessons}` : "",
		found.length ? `Señales: ${found.join(", ")}.` : "",
		`Conversación:\n${lines}`,
	]
		.filter(Boolean)
		.join("\n\n");

	const result = await ctx.llm.completeJson<Partial<Record<keyof Score, unknown>>>(
		"cheap",
		reactOnly ? reactSystem(bot) : speakSystem(bot),
		user,
		120,
	);
	if (!result || typeof result.puntaje !== "number") return null;
	// Sin un aporte concreto no hay motivo para meterse, diga lo que diga el puntaje
	const aporte = String(result.aporte ?? "").trim();
	const puntaje = !reactOnly && aporte.length < 8 ? Math.min(result.puntaje, 6) : result.puntaje;
	return {
		aporte,
		puntaje: Math.max(0, Math.min(10, puntaje)),
		tema: String(result.tema ?? ""),
		emoji: String(result.emoji ?? "👀"),
	};
}
