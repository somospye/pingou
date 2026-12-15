import { CONFIG } from "@/config";
import type { InterventionRow, MessageRow } from "@/repositories/pingouRepository";
import { getChannel, logEvent } from "./channels";
import { nowMs, type PingouContext } from "./settings";

/**
 * Aprende de cómo reacciona la gente: mide cada intervención, ajusta cuándo
 * se mete en cada canal y elige el estilo que mejor le funciona.
 */

// Reacciones que cuentan como buena o mala señal. 💀 en el chat es "me morí de risa".
const POSITIVE = new Set(
	"😂 🤣 😆 😄 😁 😊 🙂 😎 👍 👏 🙌 🔥 💯 ❤️ ❤ 🫶 ✅ ⭐ 💀 🫡 👌 🤝 💪 🎉 😹 🥇 🧠".split(" "),
);
// Emojis propios del server (:KEKW:, :kek:...) que son de risa
const POSITIVE_CUSTOM = /kek|lul|lol|pog|haha|jaja|xd|funi|zumber/i;
const NEGATIVE = new Set("👎 🙄 😒 🤡 😐 😑 🤨 💤 🚫 ❌ 🤮 😠 😡".split(" "));
const NEGATIVE_TEXT =
	/c[aá]llate|nadie te (pregunt|llam)|\bshh+\b|para ya|no molestes|qu[eé] pesad|bot (in[uú]til|tonto)|no te met/i;
const POSITIVE_TEXT =
	/gracias|jaj[aj]+|jsjs|\bxd\b|crack|genio|tienes raz[oó]n|exacto|me sirvi|funcion[oó]|buen[ií]sim/i;

export type Trigger = "mencion" | "espontaneo";
export type Action = "message" | "reaction" | "silence";

export async function recordIntervention(
	ctx: PingouContext,
	i: {
		channelId: string;
		trigger: Trigger;
		action: Action;
		style?: string;
		score?: number;
		threshold?: number;
		explored?: boolean;
		model?: string | null;
		botMessageIds?: string[];
		targetMessageId?: string | null;
		snippet: string;
	},
): Promise<number> {
	return ctx.repo.recordIntervention({
		channelId: i.channelId,
		createdAt: nowMs(ctx),
		trigger: i.trigger,
		action: i.action,
		style: i.style ?? null,
		score: i.score ?? null,
		threshold: i.threshold ?? null,
		explored: i.explored ?? false,
		model: i.model ?? null,
		botMessageIds: i.botMessageIds ?? [],
		targetMessageId: i.targetMessageId ?? null,
		snippet: i.snippet,
	});
}

/** Últimos mensajes como texto corto, para guardar con la intervención. */
export function snippetOf(rows: MessageRow[], botName: string): string {
	return rows
		.slice(-6)
		.map((m) => `${m.isBot ? botName : m.authorName}: ${m.content.slice(0, 140)}`)
		.join("\n");
}

// --- Experimentar: qué estilo probar ---

export interface StyleStat {
	style: string;
	n: number;
	avg: number;
}

export async function styleStats(ctx: PingouContext, channelId: string): Promise<StyleStat[]> {
	const outcomes = await ctx.repo.styleOutcomes(channelId);
	return Object.keys(CONFIG.AI.STYLES).map((style) => {
		const mine = outcomes.filter((o) => o.style === style).map((o) => o.outcome);
		const n = mine.length;
		return { style, n, avg: n ? mine.reduce((sum, value) => sum + value, 0) / n : 0 };
	});
}

/**
 * Elige estilo: casi siempre el que mejor le fue en el canal y a veces uno al
 * azar para seguir probando. Los estilos sin probar empiezan con nota
 * optimista, así cada uno se prueba al menos una vez.
 */
export async function chooseStyle(
	ctx: PingouContext,
	channelId: string,
	score: number,
): Promise<{ style: string; explored: boolean }> {
	// Si alguien necesita ayuda de verdad, reaccionar o hacer un chiste no sirve
	const allowed = score >= 9 ? ["corto", "dato"] : Object.keys(CONFIG.AI.STYLES);
	const stats = (await styleStats(ctx, channelId)).filter((s) => allowed.includes(s.style));
	if (ctx.random() < CONFIG.AI.EXPLORATION) {
		const pick = stats[Math.floor(ctx.random() * stats.length)];
		return { style: pick?.style ?? "corto", explored: true };
	}
	const PRIOR = 1;
	const value = (s: StyleStat) => (s.avg * s.n + PRIOR) / (s.n + 1) + ctx.random() * 0.01;
	const best = stats.reduce((a, b) => (value(b) > value(a) ? b : a));
	return { style: best.style, explored: false };
}

// --- Medir cómo le fue ---

export async function computeOutcome(
	ctx: PingouContext,
	i: InterventionRow,
): Promise<{ score: number; detail: string }> {
	const botIds = i.botMessageIds;
	// Lo que la gente dice responde al último mensaje del bot: si después habló
	// otra vez (a otra persona), lo que venga de ahí en adelante ya no cuenta
	// para esta intervención
	const nextBot = await ctx.repo.nextBotMessageAt(i.channelId, i.createdAt, botIds);
	const end = Math.min(
		i.createdAt + CONFIG.AI.TIMING.OUTCOME_WINDOW_MS,
		nextBot ? nextBot - 1 : Number.POSITIVE_INFINITY,
	);
	const after = await ctx.repo.humanMessagesBetween(i.channelId, i.createdAt, end);

	let score = 0;
	const detail: string[] = [];
	if (i.action === "message") {
		const toBot = after.filter((m) => (m.replyTo && botIds.includes(m.replyTo)) || m.mentionsBot);
		if (toBot.some((m) => NEGATIVE_TEXT.test(m.content))) {
			score -= 4;
			detail.push("le dijeron que se calle");
		} else if (toBot.length) {
			score += 2;
			detail.push("le respondieron");
			if (toBot.some((m) => POSITIVE_TEXT.test(m.content))) {
				score += 1;
				detail.push("con buena onda");
			}
		}
		const emojis = await ctx.repo.reactionEmojis(botIds);
		const pos = emojis.filter(
			(e) => POSITIVE.has(e) || (e.startsWith(":") && POSITIVE_CUSTOM.test(e)),
		).length;
		const neg = emojis.filter((e) => NEGATIVE.has(e)).length;
		if (pos) {
			score += Math.min(pos, 2);
			detail.push(`${pos} reacción(es) buena(s)`);
		}
		if (neg) {
			score -= 2 * Math.min(neg, 2);
			detail.push(`${neg} reacción(es) mala(s)`);
		}
		// Meterse y que la charla se muera es mala señal; tras responder una
		// pregunta directa, que nadie siga es normal
		if (!after.length && i.trigger === "espontaneo") {
			score -= 0.5;
			detail.push("nadie volvió a escribir");
		} else if (!toBot.length && !pos && !neg) {
			detail.push("lo ignoraron");
		}
	} else if (i.action === "reaction" && i.targetMessageId) {
		// Bien si alguien más puso una reacción al mismo mensaje
		if ((await ctx.repo.reactionEmojis([i.targetMessageId])).length) {
			score += 1;
			detail.push("otros también reaccionaron");
		} else {
			detail.push("pasó desapercibida");
		}
	}
	if (i.muted) {
		score -= 3;
		detail.push("lo mandaron a callar con el comando");
	}
	return { score: Math.max(-4, Math.min(4, score)), detail: detail.join(", ") || "sin señales" };
}

/** Mide las intervenciones cuya ventana ya terminó. Devuelve cuántas midió. */
export async function measureDue(ctx: PingouContext): Promise<number> {
	const now = nowMs(ctx);
	const due = await ctx.repo.dueForMeasure(now - CONFIG.AI.TIMING.OUTCOME_WINDOW_MS);
	for (const i of due) {
		const { score, detail } = await computeOutcome(ctx, i);
		await ctx.repo.setOutcome(i.id, score, detail, now);
		const what =
			i.action === "reaction"
				? "reacción"
				: i.trigger === "mencion"
					? "respuesta"
					: `mensaje (${i.style})`;
		const name = (await getChannel(ctx, i.channelId)).name;
		await logEvent(
			ctx,
			i.channelId,
			`${what} en #${name}: ${score >= 0 ? "+" : ""}${score} (${detail})`,
		);
		// El umbral y el cooldown son de los mensajes: las reacciones no los mueven
		if (i.trigger === "espontaneo" && i.action === "message") await adaptChannel(ctx, i.channelId);
	}
	await ctx.repo.settleSilences(now);
	return due.length;
}

/**
 * Ajusta cuándo se mete en el canal según el promedio de las últimas veces
 * que habló solo. Cada 3 mediciones, dentro de CONFIG.AI.LIMITS.
 */
export async function adaptChannel(ctx: PingouContext, channelId: string): Promise<void> {
	const recent = await ctx.repo.spontaneousOutcomes(channelId, 8);
	const total = await ctx.repo.countSpontaneousMeasured(channelId);
	if (recent.length < 3 || total % 3 !== 0) return;

	const avg = recent.reduce((sum, value) => sum + value, 0) / recent.length;
	const channel = await getChannel(ctx, channelId);
	const limits = CONFIG.AI.LIMITS;
	const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
	let threshold = channel.threshold;
	let cooldown = channel.cooldownMin;
	if (avg >= 1) {
		threshold = clamp(threshold - 0.5, limits.THRESHOLD_MIN, limits.THRESHOLD_MAX);
		cooldown = clamp(Math.round(cooldown * 0.8), limits.COOLDOWN_MIN, limits.COOLDOWN_MAX);
	} else if (avg <= 0.3) {
		threshold = clamp(threshold + 0.5, limits.THRESHOLD_MIN, limits.THRESHOLD_MAX);
		cooldown = clamp(Math.round(cooldown * 1.4), limits.COOLDOWN_MIN, limits.COOLDOWN_MAX);
	}
	if (threshold === channel.threshold && cooldown === channel.cooldownMin) return;
	await ctx.repo.updateChannel(channelId, { threshold, cooldownMin: cooldown });
	const why = avg >= 1 ? "le está yendo bien" : "lo están ignorando o no les gusta";
	await logEvent(
		ctx,
		channelId,
		`#${channel.name}: umbral ${channel.threshold} → ${threshold}, espera ${channel.cooldownMin} → ${cooldown} min (promedio ${avg.toFixed(1)}, ${why})`,
	);
}
