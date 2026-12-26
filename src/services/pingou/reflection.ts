import { CONFIG } from "@/config";
import { logEvent } from "./channels";
import { addNote } from "./memory";
import { nowMs, type PingouContext } from "./settings";

const MAX_LESSONS = 10;
let running: Promise<string> | null = null;

/** Reflexiona si juntó suficientes intervenciones medidas desde la última vez. */
export async function maybeReflect(ctx: PingouContext): Promise<void> {
	const lastId = Number((await ctx.repo.getMeta("reflection_last_id")) ?? 0);
	const lastAt = Number((await ctx.repo.getMeta("reflection_last_at")) ?? 0);
	if ((await ctx.repo.countMeasuredAfter(lastId)) < CONFIG.AI.REFLECT_EVERY) return;
	if (nowMs(ctx) - lastAt < CONFIG.AI.TIMING.REFLECT_MIN_GAP_MS) return;
	await reflect(ctx);
}

interface Reflection {
	lecciones?: Array<{ ambito?: string; donde?: string; texto?: string }>;
	nota_personal?: string;
}

/**
 * Una sola llamada: el modelo lee cómo le fue en las últimas intervenciones
 * y reescribe sus lecciones. Devuelve un resumen para mostrar.
 */
export function reflect(ctx: PingouContext): Promise<string> {
	// Si ya está reflexionando, espera esa misma reflexión
	running ??= doReflect(ctx).finally(() => {
		running = null;
	});
	return running;
}

function reflectSystem(bot: string): string {
	return `Eres ${bot}, el pingüino bot de un server de Discord, revisando cómo te ha ido. Abajo están tus últimas intervenciones con el resultado que se midió: positivo = te respondieron o reaccionaron bien, 0 = te ignoraron, negativo = reacción mala o te mandaron a callar.

Escribe lecciones cortas y concretas para la próxima vez: dónde, con quién, cuándo y cómo te conviene hablar o quedarte callado.
- Una frase por lección, como consejo para ti mismo (por ejemplo "en #dev prefieren que vaya directo al código").
- Básate en patrones (2 o más casos parecidos) o en señales fuertes (te mandaron a callar, reacción mala, alguien te respondió molesto). Con un solo caso neutro o bueno no saques ninguna regla.
- Las lecciones sobre meterte sin que te llamen salen de los casos "se metió solo"; las respuestas cuando te hablaron no dicen nada sobre eso.
- Fíjate en el promedio por canal antes de concluir: si en un canal te fue BIEN, no escribas que ahí no hables.
- Conserva las lecciones actuales que sigan valiendo y corrige las que los datos contradicen.
- Máximo ${MAX_LESSONS}. Mejor pocas y útiles que muchas obvias. No inventes nada que no esté en los datos.
- ambito: "global", "canal" (donde = nombre del canal sin #) o "persona" (donde = su nombre).
- nota_personal (opcional): algo que aprendiste sobre ti mismo, en una frase.

Devuelve solo JSON: {"lecciones": [{"ambito": "...", "donde": "...", "texto": "..."}], "nota_personal": "..."}`;
}

async function doReflect(ctx: PingouContext): Promise<string> {
	const rows = await ctx.repo.measuredInterventions(30);
	if (!rows.length) return "Todavía no tengo intervenciones medidas para reflexionar.";
	const bot = ctx.settings.botName;
	const names = await ctx.repo.channelNames([...new Set(rows.map((row) => row.channelId))]);
	const channelName = (id: string) => names.get(id) ?? id;
	const said = new Map(
		(await ctx.repo.messagesByIds(rows.flatMap((row) => row.botMessageIds))).map((m) => [
			m.id,
			m.content,
		]),
	);

	const cases = rows.map((i) => {
		const text = i.botMessageIds
			.map((id) => said.get(id))
			.filter(Boolean)
			.join(" / ");
		const how =
			i.trigger === "mencion"
				? "le hablaron"
				: `se metió solo, estilo ${i.style}, puntaje ${i.score} (umbral ${i.threshold})`;
		const did =
			i.action === "reaction" ? "reaccionó con un emoji" : `dijo: "${text.slice(0, 200)}"`;
		const o = i.outcome ?? 0;
		const verdict = o > 0.5 ? "BIEN" : o < -0.5 ? "MAL" : "NEUTRO";
		const before = (i.snippet ?? "")
			.split("\n")
			.map((line) => `    ${line}`)
			.join("\n");
		return `[${verdict} ${o >= 0 ? "+" : ""}${o}] #${channelName(i.channelId)} · ${how} · ${i.outcomeDetail}\n  antes:\n${before}\n  ${bot} ${did}`;
	});

	// Resumen por canal y tipo, para que no saque conclusiones de un solo caso
	const totals = new Map<string, { n: number; sum: number }>();
	for (const i of rows) {
		const key = `#${channelName(i.channelId)} · ${i.trigger === "mencion" ? "cuando le hablaron" : "cuando se metió solo"}`;
		const total = totals.get(key) ?? { n: 0, sum: 0 };
		total.n++;
		total.sum += i.outcome ?? 0;
		totals.set(key, total);
	}
	const totalsText = [...totals]
		.map(([key, t]) => `- ${key}: ${t.n} caso(s), promedio ${(t.sum / t.n).toFixed(1)}`)
		.join("\n");
	const current = await ctx.repo.activeLessons();
	const currentText = current.length
		? current
				.map((l) => `- (${l.scope}${l.targetName ? ` ${l.targetName}` : ""}) ${l.text}`)
				.join("\n")
		: "(ninguna)";
	const self = (await ctx.repo.notesOfKind("self")).map((n) => `- ${n.text}`).join("\n");
	const user = `Lecciones actuales:\n${currentText}\n\nTus notas personales:\n${self || "(ninguna)"}\n\nResumen:\n${totalsText}\n\nIntervenciones:\n\n${cases.join("\n\n")}`;

	const result = await ctx.llm.completeJson<Reflection>("reflect", reflectSystem(bot), user, 4000);
	if (!result?.lecciones) return "No pude reflexionar esta vez (el modelo no respondió bien).";

	const lessons = [];
	for (const lesson of result.lecciones.filter((l) => l.texto?.trim()).slice(0, MAX_LESSONS)) {
		const resolved = await resolveScope(ctx, lesson);
		// De quien pidió que no lo lea tampoco se aprende nada
		if (resolved.scope === "user" && (await ctx.repo.isIgnored(resolved.targetId ?? ""))) continue;
		lessons.push(resolved);
	}
	const now = nowMs(ctx);
	await ctx.repo.replaceLessons(lessons, now);
	const note = result.nota_personal?.trim();
	if (note) await addNote(ctx, "self", note);
	await ctx.repo.setMeta("reflection_last_id", String(rows.at(-1)?.id ?? 0));
	await ctx.repo.setMeta("reflection_last_at", String(now));

	const summary = `reflexioné sobre ${rows.length} intervenciones: ${lessons.length} lecciones${note ? " y una nota personal" : ""}`;
	await logEvent(ctx, null, summary);
	return [
		summary,
		...lessons.map((l) => `- ${l.targetName ? `(${l.targetName}) ` : ""}${l.text}`),
	].join("\n");
}

async function resolveScope(
	ctx: PingouContext,
	lesson: { ambito?: string; donde?: string; texto?: string },
): Promise<{ scope: string; targetId: string | null; targetName: string | null; text: string }> {
	const text = (lesson.texto ?? "").trim();
	const where = (lesson.donde ?? "").replace(/^[#@]/, "").trim();
	if (lesson.ambito === "canal" && where) {
		const channel = await ctx.repo.channelByName(where);
		if (channel) {
			return {
				scope: "channel",
				targetId: channel.channelId,
				targetName: `#${channel.name}`,
				text,
			};
		}
	}
	if (lesson.ambito === "persona" && where) {
		const who = await ctx.repo.findPerson(where);
		if (who) return { scope: "user", targetId: who.id, targetName: who.name, text };
	}
	return { scope: "global", targetId: null, targetName: null, text };
}
