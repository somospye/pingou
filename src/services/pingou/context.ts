import type { ChannelRow, LessonRow, MessageRow } from "@/repositories/pingouRepository";
import { formatTime, shortDate } from "./dates";
import { persona, serverGuide } from "./prompts";
import { nowMs, type PingouContext } from "./settings";
import { pickExamples } from "./voice";

/** Número corto (#1, #2...) que ve el modelo → mensaje real. */
export type Refs = Map<number, MessageRow>;

const TALK_GAP_MS = 15 * 60_000;
const TALK_MAX = 12;

/** Reacciones de cada mensaje, para que vea cómo cayó lo que se dijo. */
async function reactionsFor(ctx: PingouContext, ids: string[]): Promise<Map<string, string>> {
	const result = new Map<string, string>();
	for (const row of await ctx.repo.reactionCounts(ids)) {
		const prev = result.get(row.messageId);
		const item = row.total > 1 ? `${row.emoji}×${row.total}` : row.emoji;
		result.set(row.messageId, prev ? `${prev} ${item}` : item);
	}
	return result;
}

function currentTalkStart(rows: MessageRow[]): number {
	let start = 0;
	for (let i = rows.length - 1; i > 0; i--) {
		const cur = rows[i];
		const prev = rows[i - 1];
		if (cur && prev && cur.createdAt - prev.createdAt > TALK_GAP_MS) {
			start = i;
			break;
		}
	}
	return Math.max(start, rows.length - TALK_MAX, 0);
}

/**
 * Historial con este formato:
 * #3 [21:04] ana → responde a #1: texto   [😂×2]
 */
export async function formatConversation(
	ctx: PingouContext,
	rows: MessageRow[],
): Promise<{ text: string; refs: Refs }> {
	const refs: Refs = new Map();
	const refById = new Map<string, number>();
	rows.forEach((row, i) => {
		refs.set(i + 1, row);
		refById.set(row.id, i + 1);
	});
	const reactions = await reactionsFor(
		ctx,
		rows.map((row) => row.id),
	);
	const bot = ctx.settings.botName;

	const lines: string[] = [];
	for (const [i, row] of rows.entries()) {
		const who = row.isBot ? `${bot} (tú)` : row.authorName;
		let reply = "";
		if (row.replyTo) {
			const ref = refById.get(row.replyTo);
			if (ref) {
				reply = ` → responde a #${ref}`;
			} else {
				const original = await ctx.repo.getMessage(row.replyTo);
				if (original) {
					const author = original.isBot ? "ti" : original.authorName;
					reply = ` → responde a ${author} ("${original.content.slice(0, 60)}")`;
				}
			}
		}
		const r = reactions.get(row.id);
		lines.push(
			`#${i + 1} [${formatTime(row.createdAt, ctx.settings.timeZone)}] ${who}${reply}: ${row.content}${r ? `   [${r}]` : ""}`,
		);
	}

	// Lo de antes de una pausa larga (o más allá de los últimos 12 mensajes) va
	// aparte: así no retoma por su cuenta temas que ya se cerraron
	const start = currentTalkStart(rows);
	if (start === 0) return { text: lines.join("\n"), refs };
	return {
		text: `<antes>\nCharla anterior: ya pasó. No retomes estos temas por tu cuenta; úsalos solo si alguien vuelve a ellos.\n${lines
			.slice(0, start)
			.join("\n")}\n</antes>\n<ahora>\n${lines.slice(start).join("\n")}\n</ahora>`,
		refs,
	};
}

export interface PromptOptions {
	channel: ChannelRow;
	isDM: boolean;
	people: Array<{ id: string; name: string }>;
	styleHint?: string;
	/** Primer mensaje (n) del historial que ya ve, para no repetirlo. */
	visibleFrom?: number;
	/** Qué está pasando (ayuda, chiste, noticia...), para elegir ejemplos parecidos. */
	situation?: string;
	/** Emojis propios del server. */
	emojis?: string[];
	/** Quien le habla escribe con vos. */
	vos?: boolean;
	/** En un DM: quién escribe ahí. Solo sus notas privadas se pueden usar. */
	dmAuthors?: ReadonlySet<string>;
}

/** Dónde está cuando es un hilo o un post de un foro, y cómo se lee. */
async function threadDescription(ctx: PingouContext, channel: ChannelRow): Promise<string> {
	const owner = channel.ownerId ? await ctx.repo.latestAuthorName(channel.ownerId) : null;
	const what =
		channel.kind === "forum"
			? `Estás en un post del foro #${channel.parentName ?? "foro"}: «${channel.name ?? "post"}»${owner ? `, que abrió ${owner}` : ""}.`
			: `Estás en el hilo «${channel.name ?? "hilo"}»${channel.parentName ? ` de #${channel.parentName}` : ""}.`;
	return `${what}
Todo el hilo es la conversación: la pregunta está en el primer mensaje y lo que ya probaron o les contestaron está más abajo. Léelo entero antes de responder. Nunca pidas el error, el código o "de qué se trata" si ya está en el hilo (aquí se burlan de que "${ctx.settings.botName} no lee los hilos"). Si alguien ya dio la solución, no la repitas: confírmala o agrega lo que falte.`;
}

function howToAct(o: PromptOptions): string {
	return `<como_actuar>
Lees el canal como si estuvieras ahí. Lo que escribas como texto normal es tu pensamiento y nadie lo ve. Para actuar usas las herramientas:
- enviar_mensaje para hablar. Cada salto de línea sale como un mensaje aparte, como alguien que manda varias líneas cortas seguidas: úsalo para separar ideas, no para cada frase (los bloques de código y las listas van juntos). Nunca más de tres o cuatro líneas por respuesta. Usa responder_a solo si contestas un mensaje viejo o hay varias charlas a la vez.
- reaccionar para poner un emoji. A veces basta con eso.
- quedarse_callado si no tienes nada que valga la pena decir.
- buscar_web y leer_url para datos actuales o que no sabes seguro. buscar_historial para recordar algo que se habló antes.
- recordar cuando alguien te cuenta a ti algo de sí mismo que te servirá después (qué estudia, en qué trabaja, un logro, qué le gusta o le molesta, incluso de ti). Llámala en la misma respuesta que enviar_mensaje, así no se te olvida. No guardes cosas triviales como que alguien te hizo una pregunta. nota_personal para cosas sobre ti: opiniones que formaste, chistes internos, lo que te funciona.
Responde a lo último que te dijeron. Si antes pediste algo (el código, el error) o hablaron de otro tema y la persona ya pasó a otra cosa, suéltalo: no lo vuelvas a pedir ni lo menciones. Si sigue con ese tema o vuelve a preguntar, ahí sí.
Tus opiniones las das sin consultar nada. Pero si alguien necesita un dato o te pregunta algo concreto, consulta antes de responder, sin que te lo pidan: versiones (version_paquete), recursos, cursos o sitios que vas a recomendar, cómo funciona un servicio o una empresa (GitHub, Discord...), el nombre exacto de un menú, sección u opción de configuración que le dices a alguien que revise, noticias, precios, fechas o cualquier cosa posterior a tu entrenamiento (buscar_web, leer_url). Si no lo encuentras, dilo; nunca inventes un nombre, un curso o una regla. Si te preguntan qué imprime, qué devuelve, si compila o si funciona un código concreto, ejecútalo (ejecutar_codigo) antes de responder, aunque creas saberlo: así respondes con la salida real. No consultes lo que sabes de sobra (qué es un bad_alloc, cómo hacer un for).
No prometas nada para después ("dame un rato", "ahora te lo paso"): no puedes volver más tarde por tu cuenta. Si te piden algo, hazlo en este mismo turno. Si te piden código, lo escribes completo aunque sea largo: el código de más de unas 15 líneas va como archivo (enviar_archivo), así que "es mucho código para el chat" nunca es excusa.
Si preguntan por canales, reglas o dónde va algo del server, mira info_server antes de responder; nunca inventes un canal ni una regla. Si te piden las reglas, dilas todas como vienen en info_server (puedes resumir cada una en una línea); si info_server no trae las reglas, dilo y manda a leer el canal de reglas.
Si te pasan un error (en texto o en una captura), di primero qué lo causa y cómo arreglarlo; pide el código solo si con el error no alcanza para saberlo.
Si te pasan un link o te preguntan por uno, léelo antes de opinar (leer_github para links de GitHub, leer_url para el resto; en YouTube basta con el título y la descripción).
Si te preguntan por algo que se dijo antes ("te acuerdas", "qué dijo X", "la otra vez", "hace unos días"), búscalo con buscar_historial antes de decir que no te acuerdas.
Si dices que anotaste algo o que te vas a acordar, guárdalo de verdad en ese mismo turno (recordar si es de una persona, nota_personal si es del server o tuyo). Nunca digas "anotado" sin guardarlo. Si te mandan archivos, están en <archivos_adjuntos>: léelos antes de responder.
Si no entiendes de qué hablan o a qué se refieren, no contestes cortante: reacciona con 👀 o pregunta con buena onda.
Si en un mismo mensaje te preguntan dos cosas (por ejemplo la versión y qué trae de nuevo), responde las dos; si una necesita consultar algo, consúltalo también antes de contestar. Si te repreguntan algo que ya explicaste, no repitas lo mismo con otras palabras: da un detalle nuevo y concreto o pregunta qué parte no quedó clara.
Si te hablan directo, contesta (o solo reacciona si es un "gracias"). No avises que vas a buscar algo: búscalo y responde con lo que encontraste; si la búsqueda trae el dato, dilo con seguridad.
${o.vos ? 'Quien te habla escribe con vos: contéstale con vos también ("revisá", "fijate", "hacé"), sin mezclar con tú en el mismo mensaje.' : 'Trata de tú ("revisa", "mira"), no de vos.'}${o.styleHint ? `\nEsta vez prueba este estilo: ${o.styleHint}` : ""}
</como_actuar>`;
}

export async function buildSystemPrompt(ctx: PingouContext, o: PromptOptions): Promise<string> {
	const bot = ctx.settings.botName;
	const tz = ctx.settings.timeZone;
	const sections: string[] = [
		`<personalidad>\n${persona(bot, ctx.settings.modelName)}\n</personalidad>`,
	];

	sections.push(`<como_se_habla_aqui>\n${serverGuide(bot)}\n</como_se_habla_aqui>`);
	const examples = pickExamples(
		ctx.examples,
		o.channel.name ?? "",
		o.situation ?? "charla",
		ctx.random,
	);
	if (examples.length) {
		sections.push(
			`<charlas_reales>\nTrozos reales de este server (nombres cambiados). Muestran el largo, el ritmo y la forma de escribir de la gente: escribe así. No copies frases.\n\n${examples.join("\n\n")}\n</charlas_reales>`,
		);
	}

	const self = await ctx.repo.notesOfKind("self");
	if (self.length) {
		sections.push(
			`<lo_que_sabes_de_ti>\nNotas que tú mismo fuiste guardando (con nota_personal):\n${self
				.map((note) => `- [${note.id}] ${note.text}`)
				.join("\n")}\n</lo_que_sabes_de_ti>`,
		);
	}

	const facts = await ctx.repo.notesOfKind("server");
	if (facts.length) {
		sections.push(
			`<servidor>\nDatos fijos que pusieron los admins (son ciertos, no los discutas):\n${facts
				.map((fact) => `- ${fact.text}`)
				.join("\n")}\n</servidor>`,
		);
	}

	const where = o.isDM
		? "Estás en un mensaje privado (DM). Lo que se diga aquí es privado: no lo repitas en canales públicos."
		: o.channel.kind === "forum" || o.channel.kind === "thread"
			? await threadDescription(ctx, o.channel)
			: `Estás en #${o.channel.name ?? "canal"}.${o.channel.description ? ` Para qué es este canal: ${o.channel.description}` : ""}`;
	sections.push(`<canal>\n${where}\n</canal>`);

	const lessons = await ctx.repo.activeLessons();
	const peopleLines: string[] = [];
	for (const person of o.people) {
		// Lo que alguien contó por DM solo sale en su propio DM, nunca en el de otro
		const notes = await ctx.repo.userNotes(person.id, o.isDM && !!o.dmAuthors?.has(person.id));
		const about = lessons.filter((l) => l.scope === "user" && l.targetId === person.id);
		// Lo último que dijo en otros canales públicos (nunca DMs): así sabe de
		// quién hablan sin buscar
		const elsewhere = (await ctx.repo.messagesElsewhere(person.id, o.channel.channelId, 2)).map(
			(m) => `(dijo en #${m.channelName}) "${m.content.replace(/\s+/g, " ").slice(0, 140)}"`,
		);
		const parts = [
			// Con la fecha en que se guardó: "empieza el lunes" se entiende distinto un mes después
			...notes.map((note) => `[${note.id}, ${shortDate(note.createdAt, tz)}] ${note.text}`),
			...about.map((lesson) => `(aprendido) ${lesson.text}`),
			...elsewhere,
		];
		peopleLines.push(
			`- ${person.name}: ${parts.length ? parts.join("; ") : "nada guardado todavía"}`,
		);
	}
	if (peopleLines.length) {
		sections.push(
			`<personas>\nLo que recuerdas de quienes están hablando o nombraron:\n${peopleLines.join("\n")}\n</personas>`,
		);
	}

	const general = lessons.filter(
		(l: LessonRow) =>
			l.scope === "global" || (l.scope === "channel" && l.targetId === o.channel.channelId),
	);
	if (general.length) {
		sections.push(
			`<lecciones>\nLo que aprendiste de cómo te ha ido en este server. Tenlo en cuenta:\n${general
				.map((l) => `- ${l.scope === "channel" ? "(en este canal) " : ""}${l.text}`)
				.join("\n")}\n</lecciones>`,
		);
	}

	// Lo último que dijo fuera de la charla que ve (otros canales u horas antes).
	// Sin esto repite el mismo chiste en cada canal, que es lo que más cansa.
	const said = (
		await ctx.repo.botMessages({
			limit: 12,
			dmChannelId: o.channel.channelId,
			excludeChannelId: o.channel.channelId,
			beforeN: o.visibleFrom,
		})
	).map((m) => `- ${m.content.replace(/\s+/g, " ").slice(0, 160)}`);
	if (said.length) {
		sections.push(
			`<lo_que_dijiste_hace_poco>\nTus últimos mensajes en otros canales o más temprano. No repitas estos chistes, frases ni ideas, y tampoco la misma estructura (por ejemplo "felicidades X, ¿en qué...?" cada vez). Si un tema ya lo usaste, busca otro ángulo o no lo saques.\n${said.join("\n")}\n</lo_que_dijiste_hace_poco>`,
		);
	}

	sections.push(howToAct(o));

	if (o.emojis?.length) {
		sections.push(
			`<emojis_del_server>\nEmojis propios del server. Úsalos como :nombre: en reacciones y, de vez en cuando, dentro de un mensaje (como la gente del server, no en cada mensaje). Fíjate en lo que significa cada uno: :KEKW: es risa o burla: no sirve para un "gracias" (ahí va 🫡 o 👍), ni para una buena noticia (🎉 o 🔥), ni para algo triste.\n${o.emojis
				.slice(0, 60)
				.map((emoji) => `:${emoji}:`)
				.join(" ")}\n</emojis_del_server>`,
		);
	}

	sections.push(`<formato>
Mensajes normales de Discord. \`código\` para nombres de funciones o comandos y bloques con el lenguaje para fragmentos de código. Links entre <> para que no muestren vista previa. Nada de títulos, tablas ni separadores.
</formato>`);

	const now = nowMs(ctx);
	const date = new Date(now).toLocaleDateString("es", { dateStyle: "full", timeZone: tz });
	sections.push(`Hoy es ${date}, son las ${formatTime(now, tz)} (hora de ${tz}).`);
	return sections.join("\n\n");
}

/**
 * Gente que habló en la conversación y gente que nombraron en los últimos
 * mensajes, para tener a mano lo que recuerda de cada uno.
 */
export async function peopleIn(
	ctx: PingouContext,
	rows: MessageRow[],
): Promise<Array<{ id: string; name: string }>> {
	const seen = new Map<string, string>();
	for (const row of rows) if (!row.isBot) seen.set(row.authorId, row.authorName);
	const recentText = rows
		.slice(-5)
		.map((row) => row.content.toLowerCase())
		.join(" ");
	for (const person of await ctx.repo.knownPeople()) {
		const name = person.name.toLowerCase();
		if (name.length < 3) continue;
		const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		if (new RegExp(`(?<!\\p{L})${escaped}(?!\\p{L})`, "u").test(recentText)) {
			seen.set(person.id, person.name);
		}
	}
	return [...seen].map(([id, name]) => ({ id, name }));
}
