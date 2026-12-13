/**
 * ¿Le están hablando a él? Dos decisiones con poco margen de error:
 *
 * 1. Cuando lo nombran o lo mencionan: si le hablan a él ("@Pingou qué es X",
 *    "buena ahí pingou") o solo hablan de él ("dile a pingou", "el pr de
 *    pingou", "tas igual que pingou").
 * 2. En un hilo o post del foro donde ya participó: si el mensaje nuevo sigue
 *    la charla con él, es para otra persona, o cierra el tema ("gracias, ya
 *    funcionó").
 *
 * Primero reglas gratis que solo deciden los casos claros (posición del
 * nombre, preposición antes, @ a otra persona al principio). Lo dudoso va al
 * modelo con la estructura de la charla: quién habla, a quién responde y con
 * quién venía hablando. Sin esa estructura los modelos aciertan poco a quién
 * va dirigido un mensaje en charlas de varias personas (Tan et al., EMNLP
 * 2023); con ella mejoran bastante.
 */
import { editDistance } from "@/core/security/links";
import type { MessageRow } from "@/repositories/pingouRepository";
import type { PingouContext } from "./settings";

function tokens(text: string): string[] {
	return text.match(/@?[\p{L}\p{N}_]+/gu) ?? [];
}

function isBotName(word: string, aliases: string[]): boolean {
	const w = word.replace(/^@/, "").toLowerCase();
	return aliases.some(
		(alias) => w === alias || (alias.length >= 5 && w.length >= 4 && editDistance(w, alias) <= 1),
	);
}

/** Lo nombran, aunque sea con un apodo o mal escrito ("pingu", "pinguo"). */
export function calledByName(text: string, aliases: string[]): boolean {
	return tokens(text).some((token) => isBotName(token, aliases));
}

export type Addressing = "habla" | "nombra" | "dudoso";

// Lo que se dice antes de llamar a alguien: "dale pingou", "oye pingou"
const LEAD_IN = new Set(
	"dale oye oe ey eh hey che hola holi buenas bueno weno y ya a ver mira pues jaja jajaja xd ok okey ahh ah uy bro wey we po pe".split(
		" ",
	),
);
// Antes del nombre indican que hablan de él: "dile a pingou", "el pr de pingou"
const REFERENCE_BEFORE = new Set(
	"a al de del el la los con como para por sin sobre que q tipo contra un una este ese mi tu su nuestro".split(
		" ",
	),
);
// Después del nombre, verbos en tercera persona: "pingou es...", "pingou tienen que..."
const THIRD_PERSON_AFTER =
	/^(es|est[aá]|era|fue|son|tiene|hace|dice|dijo|no|ya|puede|podr[ií]a|sabe|anda|va|se|lo|le|les|nunca|siempre|solo|s[oó]lo|tambi[eé]n|tampoco|ser[ií]a|estaba|deber[ií]a)$/i;

/**
 * Reglas para cuando lo nombran. Solo devuelven "habla" o "nombra" cuando el
 * caso es claro; si no, "dudoso".
 */
export function mentionRule(text: string, aliases: string[]): Addressing {
	const t = tokens(text);
	const i = t.findIndex((word) => isBotName(word, aliases));
	if (i < 0) return "nombra";
	const before = t.slice(0, i).map((word) => word.toLowerCase());
	const prev = before.at(-1);
	const next = t[i + 1]?.toLowerCase();

	// "@ana ... pingou": le habla a otra persona
	if (t[0]?.startsWith("@") && !isBotName(t[0], aliases)) return "nombra";
	// "dile a pingou", "el de @Pingou", "igual que pingou"
	if (prev && REFERENCE_BEFORE.has(prev.replace(/^@/, ""))) return "nombra";
	// Al principio (o después de "dale", "oye"...): lo llaman a él
	if (before.every((word) => LEAD_IN.has(word))) {
		if (!next) return "habla";
		// "pingou es un bot", "pingou tienen que hacerlo de cero": hablan de él
		if (THIRD_PERSON_AFTER.test(next) || /^\p{L}{3,}(an|en)$/u.test(next)) return "dudoso";
		return "habla";
	}
	// Al final después de una coma: "gracias, pingou"
	const rest = t
		.slice(i + 1)
		.filter((word) => !/^(xd+|jaj[aj]*|jsjs+|pls|plis|porfa)$/i.test(word));
	const name = (t[i] ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	if (!rest.length && new RegExp(`,\\s*@?${name}`, "i").test(text)) return "habla";
	return "dudoso";
}

/** Una línea por mensaje con quién habla y a quién responde. */
export function structured(rows: MessageRow[], focusId: string, botName: string): string {
	const byId = new Map(rows.map((row) => [row.id, row]));
	return rows
		.map((row) => {
			const who = row.isBot ? `${botName} (el bot)` : row.authorName;
			const target = row.replyTo ? byId.get(row.replyTo) : undefined;
			const replying = target
				? ` (respondiendo a ${target.isBot ? botName : target.authorName})`
				: "";
			const mark = row.id === focusId ? ">>> " : "";
			return `${mark}${who}${replying}: ${row.content.replace(/\s+/g, " ").slice(0, 300)}`;
		})
		.join("\n");
}

function mentionSystem(bot: string): string {
	const low = bot.toLowerCase();
	return `Decides a quién le habla un mensaje de un chat de Discord en el que participa ${bot}, un bot del server.
Te paso los últimos mensajes; el que hay que decidir está marcado con >>>. En ese mensaje nombran a ${bot}.

"le_habla": el mensaje es para ${bot}: le pregunta o le pide algo, lo saluda, le contesta, lo felicita, lo insulta o le habla en segunda persona. Ejemplos: "@${bot} qué es docker", "bien ahí ${low}", "eres medio lento ${low}", "${low} explicame esto".
"habla_de_el": el mensaje es para otras personas y solo nombra a ${bot}: hablan de él, de su código, lo comparan, cuentan algo que dijo o le piden a otra persona que le diga algo. Ejemplos: "dile a ${low} que...", "el último pr de ${low}", "tas igual que ${low}", "${low} es medio tonto", "${low} ya no responde nada".

Pistas:
- Vocativo: el nombre suelto al principio o al final de la frase, con o sin coma, como quien llama a alguien ("${low} ayúdame", "bien hecho ${low}", "gracias ${low}", "qué onda ${low}") → le_habla.
- Segunda persona dirigida al bot (te crees, eres, tienes, sabés, tu código) junto a su nombre → le_habla.
- El nombre como parte de la frase, en tercera persona o después de a/de/el/con/que ("${low} evoluciona", "corriendo ${low}", "le digo a ${low}") → habla_de_el.
- Si la persona venía charlando con otro y nombra al bot de pasada → habla_de_el.
Responde solo JSON: {"para": "le_habla" | "habla_de_el"}`;
}

/**
 * Lo nombraron: ¿le hablan a él? Reglas primero; lo dudoso lo decide el
 * modelo con la charla. Si el modelo falla: un @ cuenta como que le hablan,
 * el nombre suelto no.
 */
export async function addressedByMention(
	ctx: PingouContext,
	text: string,
	rows: MessageRow[],
	focusId: string,
	pinged: boolean,
): Promise<{ addressed: boolean; how: string }> {
	const rule = mentionRule(text, ctx.settings.aliases);
	if (rule !== "dudoso") return { addressed: rule === "habla", how: `regla: ${rule}` };
	const bot = ctx.settings.botName;
	const out = await ctx.llm.completeJson<{ para?: string }>(
		"classify",
		mentionSystem(bot),
		structured(rows.slice(-10), focusId, bot),
		60,
	);
	if (out?.para === "le_habla") return { addressed: true, how: "modelo: le habla" };
	if (out?.para === "habla_de_el") return { addressed: false, how: "modelo: habla de él" };
	return { addressed: pinged, how: "modelo no respondió" };
}

export type ThreadTurn = "conmigo" | "otros" | "cierre";

// Cierra el tema: agradece, ya funcionó o va a probar, sin preguntar nada
const CLOSING =
	/^(gracias|grax|thx|ty|listo|ya (funcion[oó]|est[aá]|sali[oó]|qued[oó]|lo arregl[eé]|lo solucion[eé])|funcion[oó]|solucionado|resuelto|ok(ey)?|dale|perfecto|genial|ya miro|lo pruebo|voy a probar|a ver si sale)\b/i;

/**
 * Reglas gratis para un hilo donde ya habló. Si después del bot escribió
 * otra persona, la charla siguió entre ellos. Si escribe quien recibió la
 * respuesta del bot, sigue con él (o cierra). Lo demás queda "dudoso" y lo
 * decide el modelo.
 */
export function threadRule(
	rows: MessageRow[],
	focus: { id: string; authorId: string; content: string },
	ownerId: string | null,
): ThreadTurn | "dudoso" {
	const before = rows.filter((row) => row.id !== focus.id);
	const botIndex = before.findLastIndex((row) => row.isBot);
	const bot = before[botIndex];
	if (!bot) return "dudoso";
	const after = before.slice(botIndex + 1);
	if (after.some((row) => !row.isBot && row.authorId !== focus.authorId)) return "otros";
	const answered = bot.replyTo
		? before.find((row) => row.id === bot.replyTo)?.authorId
		: before
				.slice(0, botIndex)
				.reverse()
				.find((row) => !row.isBot)?.authorId;
	if (focus.authorId !== answered && focus.authorId !== ownerId) return "dudoso";
	const text = focus.content.trim();
	const stillStuck = /\b(pero|sigue|error|falla|no (me )?(funciona|sale|anda|carga))\b|\?/i.test(
		text,
	);
	return CLOSING.test(text) && !stillStuck ? "cierre" : "conmigo";
}

function threadSystem(bot: string): string {
	return `Lees un hilo de Discord (un post de un foro de ayuda o un hilo) en el que ${bot}, un bot del server, ya participó. Te paso el primer mensaje del hilo y los últimos; el que hay que decidir está marcado con >>>.

"conmigo": el mensaje sigue la charla con ${bot}: contesta algo que el bot preguntó, cuenta si funcionó lo que el bot sugirió, le hace una pregunta nueva o le pide algo, o sigue pidiendo ayuda y nadie más está ayudando.
"otros": el mensaje es para otra persona del hilo (alguien más está ayudando y le contesta a esa persona) o es charla entre ellos que no necesita al bot.
"cierre": le responde al bot (lo último que le sugirieron fue del bot) y solo agradece, dice que ya está resuelto, acusa recibo o avisa que va a probar ("listo, lo intento", "ya miro", "a ver si sale"), sin preguntar ni pedir nada nuevo.

Si hay una persona humana ayudando y el mensaje le responde a ella (aunque sea un "gracias" o un "listo, lo intento"), es "otros" aunque el bot haya hablado antes. Mira quién dijo lo último que el mensaje contesta.
Responde solo JSON: {"para": "conmigo" | "otros" | "cierre"}`;
}

/**
 * En un hilo donde ya habló: ¿el mensaje nuevo sigue la charla con él? El
 * modelo ve el primer mensaje del hilo (la pregunta) y los últimos 20.
 */
export async function threadTurn(
	ctx: PingouContext,
	starter: MessageRow | null,
	rows: MessageRow[],
	focusId: string,
): Promise<ThreadTurn | null> {
	const bot = ctx.settings.botName;
	const recent = rows.slice(-20);
	const head =
		starter && !recent.some((row) => row.id === starter.id)
			? `${structured([starter], "", bot)}\n[...]\n`
			: "";
	const out = await ctx.llm.completeJson<{ para?: string }>(
		"classify",
		threadSystem(bot),
		head + structured(recent, focusId, bot),
		60,
	);
	return out?.para === "conmigo" || out?.para === "otros" || out?.para === "cierre"
		? out.para
		: null;
}
