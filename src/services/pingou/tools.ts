import type { MessageRow } from "@/repositories/pingouRepository";
import type { Refs } from "./context";
import { dueFromDayHour, whenFromText } from "./dates";
import type { ToolDef } from "./llm";
import { addNote, TRIVIAL_NOTE } from "./memory";
import { nowMs, type PingouContext } from "./settings";
import {
	chatParts,
	cleanText,
	dropRepeatedFillers,
	dropSpeakerPrefix,
	nearlySame,
	type StyleState,
	styleIssue,
} from "./style";
import type { ChatPort } from "./types";
import { findGif, packageVersion, readGithub, readUrl, runCode, searchWeb } from "./web";

/** Estado de un turno del agente, compartido entre las tools. */
export interface TurnState extends StyleState {
	port: ChatPort;
	channelId: string;
	channelName: string;
	isDM: boolean;
	refs: Refs;
	startedAt: number;
	sentIds: string[];
	reactedTo: string | null;
	silent: boolean;
	toolsUsed: string[];
	/** Último mensaje (n) que el modelo ya leyó. */
	seenUpTo: number;
	/** Lo que mandó en este turno, para saber si cumplió lo que le pidieron. */
	sentTexts: string[];
	sentFile: boolean;
	/** Cada línea como un mensaje aparte (en el foro va todo junto). */
	splitLines?: boolean;
}

/** Pausa de "escribiendo" antes de un mensaje, según su largo (como alguien que tipea rápido). */
export function typingDelay(text: string): number {
	return Math.min(700 + text.length * 30, 6_000);
}

/**
 * "Escribiendo..." y después el mensaje. Solo se muestra cuando ya decidió
 * qué decir: si se queda callado o solo reacciona, nunca aparece.
 */
async function typeThen<T>(ctx: PingouContext, s: TurnState, text: string, send: () => Promise<T>) {
	await s.port.typing(s.channelId).catch(() => {});
	await ctx.sleep(typingDelay(text));
	return send();
}

const MAX_SENDS = 3;

function tool(
	name: string,
	description: string,
	properties: Record<string, unknown>,
	required: string[],
): ToolDef {
	return {
		type: "function",
		function: { name, description, parameters: { type: "object", properties, required } },
	};
}

export const TOOLS: ToolDef[] = [
	tool(
		"enviar_mensaje",
		"Escribe un mensaje en el canal. Es la única forma de hablar: el texto fuera de las herramientas nadie lo ve.",
		{
			texto: { type: "string", description: "Lo que dices, como lo escribirías en el chat" },
			responder_a: {
				type: "integer",
				description:
					"Número (#) del mensaje al que respondes. Solo si hace falta aclarar a quién le hablas.",
			},
		},
		["texto"],
	),
	tool(
		"reaccionar",
		"Pone una reacción con un emoji en un mensaje.",
		{
			emoji: {
				type: "string",
				description: "Un emoji unicode (😂) o uno del server entre dos puntos (:KEKW:)",
			},
			mensaje: { type: "integer", description: "Número (#) del mensaje. Por defecto el último." },
		},
		["emoji"],
	),
	tool(
		"quedarse_callado",
		"No dice nada esta vez. Úsalo si no tienes nada que valga la pena aportar.",
		{ motivo: { type: "string", description: "Por qué (solo lo ves tú)" } },
		[],
	),
	tool(
		"buscar_web",
		"Busca en internet. Para noticias, versiones, precios o cualquier dato que pudo cambiar o que no sabes seguro.",
		{
			consulta: {
				type: "string",
				description: "Qué buscar, corto (2 a 5 palabras), en inglés para temas técnicos",
			},
		},
		["consulta"],
	),
	tool(
		"leer_url",
		"Lee el contenido de una página web (por ejemplo un link que pasó alguien).",
		{ url: { type: "string" } },
		["url"],
	),
	tool(
		"buscar_historial",
		'Busca mensajes viejos del server que contengan esas palabras. Úsala cuando pregunten por algo que se dijo antes ("te acuerdas...", "qué dijo X sobre...") antes de decir que no te acuerdas.',
		{ texto: { type: "string", description: "Palabras clave" } },
		["texto"],
	),
	tool(
		"recordar",
		"Guarda algo que una persona te contó a ti de sí misma, para acordarte en otras conversaciones (qué estudia, en qué trabaja, logros, qué le gusta o le molesta). Solo cosas de esa persona: los chistes internos o costumbres del server van con nota_personal. No guardes lo que te preguntan ni de qué se habló.",
		{
			persona: { type: "string", description: "Nombre de la persona" },
			nota: {
				type: "string",
				description:
					'Lo que quieres recordar, corto. Fechas con día y mes, no relativas ("empieza a trabajar el lunes 14/12", no "el lunes"): la nota se lee semanas después',
			},
			reemplaza: {
				type: "integer",
				description: "Id de una nota vieja que esta corrige (opcional)",
			},
		},
		["persona", "nota"],
	),
	tool(
		"nota_personal",
		"Guarda algo sobre ti mismo o sobre el server: una opinión que formaste, un chiste interno, una costumbre del server que te piden recordar.",
		{
			nota: { type: "string" },
			reemplaza: {
				type: "integer",
				description: "Id de una nota tuya que esta corrige (opcional)",
			},
		},
		["nota"],
	),
	tool(
		"enviar_archivo",
		"Manda un archivo en vez de un mensaje: úsalo siempre que te pidan código de más de ~15 líneas (un CRUD, una API, un script), configs o textos largos. Así no llenas el chat y no tienes que recortar nada.",
		{
			nombre: {
				type: "string",
				description: "Nombre con extensión, por ejemplo main.py o config.json",
			},
			contenido: { type: "string", description: "El contenido completo del archivo" },
			texto: { type: "string", description: "Mensaje corto que acompaña al archivo (opcional)" },
		},
		["nombre", "contenido"],
	),
	tool(
		"version_paquete",
		"Versión actual exacta de un paquete, lenguaje o programa, desde la fuente oficial. Úsala antes de afirmar cuál es la última versión de algo. Para saber qué trae una versión, después lee sus release notes o el changelog (leer_url o buscar_web).",
		{
			ecosistema: {
				type: "string",
				enum: ["npm", "pypi", "crates", "github", "producto"],
				description:
					"npm, pypi o crates para librerías; github para un repo (dueño/repo); producto para lenguajes, runtimes, sistemas y frameworks (python, nodejs, java, ubuntu, react, django...)",
			},
			nombre: { type: "string" },
		},
		["ecosistema", "nombre"],
	),
	tool(
		"ejecutar_codigo",
		"Ejecuta un fragmento de código en un entorno aislado y devuelve la salida real. Úsalo siempre que pregunten qué imprime, qué devuelve o si compila un código, antes de responder.",
		{
			lenguaje: {
				type: "string",
				description:
					"python, javascript, typescript, c, cpp, java, rust, go, csharp, php, ruby, bash o sql",
			},
			codigo: { type: "string" },
		},
		["lenguaje", "codigo"],
	),
	tool(
		"leer_github",
		"Lee un link de GitHub: un archivo, un issue, un pull request o el README de un repo.",
		{ url: { type: "string" } },
		["url"],
	),
	tool(
		"crear_hilo",
		"Abre un hilo a partir de un mensaje y escribe ahí. Para ayudas largas que llenarían el canal.",
		{
			titulo: { type: "string", description: "Título corto del hilo" },
			texto: { type: "string", description: "Primer mensaje dentro del hilo" },
			mensaje: {
				type: "integer",
				description: "Número (#) del mensaje desde el que se abre. Por defecto el último.",
			},
		},
		["titulo", "texto"],
	),
	tool(
		"crear_encuesta",
		"Crea una encuesta de Discord. Para debates donde cada uno tiene su opinión (tabs o espacios, qué lenguaje aprender). Usa exactamente las opciones que pidieron, sin agregar otras.",
		{
			pregunta: { type: "string" },
			opciones: {
				type: "array",
				items: { type: "string" },
				description: "De 2 a 6 opciones cortas",
			},
			horas: { type: "integer", description: "Cuánto dura, de 1 a 168. Por defecto 24" },
		},
		["pregunta", "opciones"],
	),
	tool(
		"recordatorio",
		'Programa un recordatorio: cuando llegue la hora, escribes en este canal avisándole a la persona. Para "en X minutos/horas" usa minutos; para un día y hora ("mañana a las 9", "el viernes a las 18") usa dia y hora, y la fecha se calcula sola.',
		{
			minutos: {
				type: "integer",
				description: "En cuántos minutos, de 1 a 43200 (30 días). Solo para plazos relativos",
			},
			dia: {
				type: "string",
				description:
					"hoy, mañana, pasado mañana, un día de la semana (lunes...domingo) o una fecha AAAA-MM-DD",
			},
			hora: {
				type: "string",
				description: "Hora en formato 24 h, HH:MM (por ejemplo 09:00 o 18:30)",
			},
			texto: {
				type: "string",
				description:
					"Qué hay que recordarle, corto y sin nombrarla ni saludar (por ejemplo: lo del examen)",
			},
			persona: { type: "string", description: "A quién (por defecto quien lo pidió)" },
		},
		["texto"],
	),
	tool(
		"info_server",
		"Canales reales del server con su descripción, y las reglas. Úsala siempre antes de decirle a alguien en qué canal preguntar algo o de hablar de las reglas.",
		{},
		[],
	),
	tool(
		"enviar_gif",
		"Manda un GIF de reacción. Casi nunca: prefiere los emojis del server. Solo cuando un GIF encaja mucho mejor que cualquier palabra.",
		{ busqueda: { type: "string", description: "Qué buscar, en inglés, 1 a 3 palabras" } },
		["busqueda"],
	),
];

// Acciones que terminan el turno: tras usarlas no hace falta otra llamada al modelo
export const FINAL_TOOLS = new Set([
	"enviar_mensaje",
	"reaccionar",
	"quedarse_callado",
	"enviar_archivo",
	"crear_hilo",
	"crear_encuesta",
	"enviar_gif",
]);

// Tools cuyo resultado el modelo tiene que leer antes de seguir
export const INFO_TOOLS = new Set([
	"buscar_web",
	"leer_url",
	"buscar_historial",
	"version_paquete",
	"ejecutar_codigo",
	"leer_github",
	"info_server",
]);

/** Las tools que la plataforma permite usar ahora. */
export function toolsFor(ctx: PingouContext, port: ChatPort, onlyFinal = false): ToolDef[] {
	const unavailable = new Set<string>();
	if (!port.sendFile) unavailable.add("enviar_archivo");
	if (!port.createThread) unavailable.add("crear_hilo");
	if (!port.createPoll) unavailable.add("crear_encuesta");
	if (!port.serverInfo) unavailable.add("info_server");
	if (!ctx.settings.tenorKey) unavailable.add("enviar_gif");
	return TOOLS.filter(
		(t) => !unavailable.has(t.function.name) && (!onlyFinal || FINAL_TOOLS.has(t.function.name)),
	);
}

export function lastHumanMessage(refs: Refs): MessageRow | undefined {
	return [...refs.values()].reverse().find((m) => !m.isBot);
}

/** Envía y guarda el mensaje del bot en el historial. */
export async function sendAsBot(
	ctx: PingouContext,
	port: ChatPort,
	target: { channelId: string; channelName: string; isDM: boolean },
	text: string,
	replyTo?: string,
	pingUserId?: string,
): Promise<string> {
	const id = await port.send(target.channelId, text, replyTo, pingUserId);
	await ctx.repo.saveMessage({
		id,
		channelId: target.channelId,
		channelName: target.channelName,
		authorId: "bot",
		authorName: ctx.settings.botName,
		isBot: true,
		content: text,
		replyTo: replyTo ?? null,
		mentionsBot: false,
		isDm: target.isDM,
		createdAt: nowMs(ctx),
	});
	return id;
}

/** Ejecuta una tool que pidió el modelo y devuelve lo que el modelo va a leer. */
export async function runTool(
	ctx: PingouContext,
	name: string,
	rawArgs: string,
	s: TurnState,
): Promise<string> {
	let args: Record<string, unknown>;
	try {
		const parsed: unknown = rawArgs ? JSON.parse(rawArgs) : {};
		args = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
	} catch {
		return "Error: los argumentos no son JSON válido";
	}
	s.toolsUsed.push(name);
	const str = (key: string) => {
		const value = args[key];
		return typeof value === "string" ? value.trim() : "";
	};
	const int = (key: string) => {
		const value = args[key];
		return typeof value === "number" ? Math.trunc(value) : undefined;
	};

	try {
		switch (name) {
			case "enviar_mensaje":
				return await sendMessage(ctx, s, str("texto"), int("responder_a"));
			case "reaccionar":
				return await react(s, str("emoji"), int("mensaje"));
			case "quedarse_callado":
				s.silent = true;
				return "ok";
			case "buscar_web":
				return await searchWeb(ctx, str("consulta"));
			case "leer_url":
				return await readUrl(ctx, str("url"));
			case "buscar_historial":
				return await searchHistory(ctx, s, str("texto"));
			case "recordar":
				return await remember(ctx, s, str("persona"), str("nota"), int("reemplaza"));
			case "nota_personal": {
				const note = str("nota");
				if (!note) return "Error: nota vacía";
				if (TRIVIAL_NOTE.test(note)) {
					return "No guardado: que alguien preguntó algo no es una nota sobre ti ni sobre el server";
				}
				const id = await addNote(ctx, "self", note, { replaceId: int("reemplaza") });
				return `guardado [${id}]`;
			}
			case "enviar_archivo": {
				const content = typeof args["contenido"] === "string" ? args["contenido"] : "";
				return await sendFile(ctx, s, str("nombre"), content, str("texto"));
			}
			case "version_paquete":
				return await packageVersion(ctx, str("ecosistema"), str("nombre"));
			case "ejecutar_codigo": {
				const code = typeof args["codigo"] === "string" ? args["codigo"] : "";
				return await runCode(ctx, str("lenguaje"), code);
			}
			case "leer_github":
				return await readGithub(ctx, str("url"));
			case "crear_hilo":
				return await createThread(ctx, s, str("titulo"), str("texto"), int("mensaje"));
			case "crear_encuesta": {
				const options = Array.isArray(args["opciones"]) ? args["opciones"].map(String) : [];
				return await createPoll(s, str("pregunta"), options, int("horas"));
			}
			case "recordatorio":
				return await reminder(ctx, s, {
					day: str("dia"),
					hour: str("hora"),
					minutes: int("minutos"),
					text: str("texto"),
					person: str("persona"),
				});
			case "info_server":
				return s.port.serverInfo ? await s.port.serverInfo(s.channelId) : "No disponible aquí";
			case "enviar_gif":
				return await sendGif(ctx, s, str("busqueda"));
			default:
				return `Error: no existe la herramienta ${name}`;
		}
	} catch (error) {
		return `Error: ${error instanceof Error ? error.message : String(error)}`;
	}
}

// --- Hablar y reaccionar ---

/** Mensajes suyos recientes para los filtros de estilo. */
async function recentOwn(ctx: PingouContext, s: TurnState) {
	const [anywhere, here] = await Promise.all([
		ctx.repo.botMessages({ limit: 5, dmChannelId: s.channelId }),
		ctx.repo.botMessages({ limit: 6, channelId: s.channelId }),
	]);
	return { anywhere: anywhere.map((m) => m.content), here: here.map((m) => m.content) };
}

/** Limpia el texto y revisa el estilo. Devuelve el texto final o el motivo para reescribir. */
async function prepareText(
	ctx: PingouContext,
	s: TurnState,
	raw: string,
): Promise<{ text: string } | { issue: string }> {
	const own = await recentOwn(ctx, s);
	const people = [...s.refs.values()].filter((m) => !m.isBot).map((m) => m.authorName);
	const speakers = [ctx.settings.botName, ...people];
	const cleaned = cleanText(dropSpeakerPrefix(raw, speakers), ctx.settings.botName);
	const { text } = dropRepeatedFillers(cleaned, own.anywhere, people);
	if (!text) return { issue: "Error: mensaje vacío" };
	const issue = styleIssue(
		text,
		s,
		own.here,
		[...s.refs.values()].filter((m) => !m.isBot).map((m) => m.content),
	);
	return issue ? { issue } : { text };
}

async function sendMessage(
	ctx: PingouContext,
	s: TurnState,
	raw: string,
	replyRef?: number,
): Promise<string> {
	if (s.sentTexts.length >= MAX_SENDS) return "Error: ya mandaste suficientes mensajes";
	const prepared = await prepareText(ctx, s, raw);
	if ("issue" in prepared) return prepared.issue;
	const text = prepared.text;
	if (s.sentTexts.some((sent) => nearlySame(sent, text))) {
		return "Omitido: es casi lo mismo que ya mandaste en este turno. No hace falta repetirlo.";
	}

	// Si mientras pensaba la charla siguió, se lo muestra y lo deja decidir de
	// nuevo, para no responder algo que ya quedó viejo
	const missed = await newMessages(ctx, s);
	if (missed) return missed;

	// Cada línea sale como un mensaje aparte, con su "escribiendo..." antes,
	// como alguien que manda varios mensajes cortos seguidos
	const replyTo = replyRef ? s.refs.get(replyRef)?.id : undefined;
	const parts = s.splitLines === false ? [text] : chatParts(text);
	for (const [i, part] of parts.entries()) {
		const id = await typeThen(ctx, s, part, () =>
			sendAsBot(ctx, s.port, s, part, i === 0 ? replyTo : undefined),
		);
		s.sentIds.push(id);
	}
	s.sentTexts.push(text);
	return "enviado";
}

async function react(s: TurnState, emoji: string, ref?: number): Promise<string> {
	let clean = emoji.replace(/\s/g, "");
	if (/^\w{2,32}$/.test(clean)) clean = `:${clean}:`; // "KEKW" → ":KEKW:"
	const custom = /^:\w{2,32}:$/.test(clean);
	if (!clean || (!custom && (clean.length > 12 || /[a-z0-9:]/i.test(clean)))) {
		return "Error: usa un emoji unicode o uno del server como :KEKW:";
	}
	const target = ref ? s.refs.get(ref) : lastHumanMessage(s.refs);
	if (!target) return "Error: no encontré ese mensaje";
	// Contestar y encima reaccionar al mismo mensaje sobra (y un :KEKW: a una
	// pregunta normal suena a burla): con el texto alcanza
	if (s.sentIds.length && target.id === lastHumanMessage(s.refs)?.id) {
		return "Omitido: ya respondiste con texto, no hace falta reaccionar además.";
	}
	await s.port.react(s.channelId, target.id, clean);
	s.reactedTo = target.id;
	return "ok";
}

async function newMessages(ctx: PingouContext, s: TurnState): Promise<string | null> {
	const rows = await ctx.repo.humanMessagesAfter(s.channelId, s.seenUpTo);
	if (!rows.length) return null;
	const lines = rows.map((m) => {
		const ref = s.refs.size + 1;
		s.refs.set(ref, m);
		return `#${ref} ${m.authorName}: ${m.content}`;
	});
	s.seenUpTo = rows.at(-1)?.n ?? s.seenUpTo;
	return `No se envió: mientras pensabas llegaron mensajes nuevos:\n${lines.join("\n")}\nDecide de nuevo: puedes mandar otro mensaje (con responder_a si hace falta), reaccionar o quedarte callado si ya no hace falta.`;
}

// --- Memoria e historial ---

async function searchHistory(ctx: PingouContext, s: TurnState, text: string): Promise<string> {
	const words = text
		.toLowerCase()
		.split(/\s+/)
		.filter((word) => word.length >= 3)
		.slice(0, 5);
	if (!words.length) return "Error: pon al menos una palabra de 3 letras";
	// Cada palabra puede estar en el texto o en el nombre de quien lo dijo
	// ("mati docker" = mensajes de mati que hablan de docker). Si con todas no
	// hay nada, se prueba con cualquiera. No repite lo que ya ve.
	const beforeN = s.refs.get(1)?.n ?? Number.MAX_SAFE_INTEGER;
	const search = (every: boolean) =>
		ctx.repo.searchMessages({ words, every, channelId: s.channelId, beforeN, limit: 8 });
	let rows = await search(true);
	if (!rows.length && words.length > 1) rows = await search(false);
	if (!rows.length) return "No encontré nada";
	const bot = ctx.settings.botName;
	return rows
		.reverse()
		.map((m) => {
			const date = new Date(m.createdAt).toLocaleString("es", {
				dateStyle: "short",
				timeStyle: "short",
				timeZone: ctx.settings.timeZone,
			});
			const where = m.isDm ? "DM" : `#${m.channelName}`;
			return `[${date}] ${where} ${m.isBot ? `${bot} (tú)` : m.authorName}: ${m.content.slice(0, 250)}`;
		})
		.join("\n");
}

async function remember(
	ctx: PingouContext,
	s: TurnState,
	person: string,
	note: string,
	replaceId?: number,
): Promise<string> {
	if (!person || !note) return "Error: falta la persona o la nota";
	// Notas como "preguntó por X" no sirven para nada después
	if (TRIVIAL_NOTE.test(note)) {
		return "No guardado: eso es trivial, guarda solo lo que la persona cuenta de sí misma";
	}
	const wanted = person.replace(/^@/, "").toLowerCase();
	const theirs = [...s.refs.values()].filter(
		(m) => !m.isBot && m.authorName.toLowerCase() === wanted,
	);
	const fromConversation = theirs[0];
	const who = fromConversation
		? { id: fromConversation.authorId, name: fromConversation.authorName }
		: await ctx.repo.findPerson(person);
	if (!who) return `Error: no conozco a ${person}`;
	if (await ctx.repo.isIgnored(who.id)) {
		return `No guardado: ${who.name} pidió que no guardes nada sobre esa persona`;
	}
	// Lo que oye de pasada no se anota: Discord prohíbe perfilar usuarios
	if (!theirs.some((m) => m.mentionsBot || m.isDm)) {
		return `No guardado: ${who.name} no te lo contó a ti. Solo guardas lo que alguien te cuenta de sí mismo`;
	}
	const id = await addNote(ctx, "user", note, {
		ownerId: who.id,
		ownerName: who.name,
		private: s.isDM,
		replaceId,
	});
	return `guardado [${id}]`;
}

// --- Archivos, hilos, encuestas, GIFs ---

async function sendFile(
	ctx: PingouContext,
	s: TurnState,
	name: string,
	content: string,
	text: string,
): Promise<string> {
	if (!s.port.sendFile) return "Error: aquí no se pueden mandar archivos";
	if (!name || !content.trim()) return "Error: falta el nombre o el contenido";
	const missed = await newMessages(ctx, s);
	if (missed) return missed;
	let caption = "";
	if (text) {
		const prepared = await prepareText(ctx, s, text);
		if ("issue" in prepared) return prepared.issue;
		caption = prepared.text;
	}
	const fileName = name.replace(/[^\w.-]/g, "_").slice(0, 60);
	const sendFileNow = s.port.sendFile.bind(s.port);
	const id = await typeThen(ctx, s, caption, () =>
		sendFileNow(s.channelId, fileName, content, caption),
	);
	// En el historial queda como un mensaje suyo, para que sepa que lo mandó
	await ctx.repo.saveMessage({
		id,
		channelId: s.channelId,
		channelName: s.channelName,
		authorId: "bot",
		authorName: ctx.settings.botName,
		isBot: true,
		content: `${caption ? `${caption} ` : ""}[mandó el archivo ${fileName}, ${content.split("\n").length} líneas]`,
		replyTo: null,
		mentionsBot: false,
		isDm: s.isDM,
		createdAt: nowMs(ctx),
	});
	s.sentIds.push(id);
	s.sentFile = true;
	return "enviado";
}

async function createThread(
	ctx: PingouContext,
	s: TurnState,
	title: string,
	text: string,
	ref?: number,
): Promise<string> {
	if (!s.port.createThread) return "Error: aquí no se pueden crear hilos";
	if (s.isDM) return "Error: en un DM no hay hilos";
	const target = ref ? s.refs.get(ref) : lastHumanMessage(s.refs);
	if (!target || !title || !text) return "Error: falta el título, el texto o el mensaje";
	const prepared = await prepareText(ctx, s, text);
	if ("issue" in prepared) return prepared.issue;
	const id = await s.port.createThread(s.channelId, target.id, title.slice(0, 90), prepared.text);
	s.sentIds.push(id);
	s.sentTexts.push(prepared.text);
	return "hilo creado";
}

async function createPoll(
	s: TurnState,
	question: string,
	options: string[],
	hours?: number,
): Promise<string> {
	if (!s.port.createPoll) return "Error: aquí no se pueden crear encuestas";
	const clean = options
		.map((option) => option.trim().slice(0, 55))
		.filter(Boolean)
		.slice(0, 6);
	if (!question || clean.length < 2) return "Error: hacen falta una pregunta y al menos 2 opciones";
	const id = await s.port.createPoll(
		s.channelId,
		question.slice(0, 300),
		clean,
		Math.min(168, Math.max(1, hours ?? 24)),
	);
	s.sentIds.push(id);
	return "encuesta creada";
}

async function sendGif(ctx: PingouContext, s: TurnState, query: string): Promise<string> {
	if (!ctx.settings.tenorKey) return "Error: no hay GIFs configurados";
	const link = await findGif(ctx, query, ctx.random);
	if (!link) return "No encontré un GIF para eso";
	const id = await sendAsBot(ctx, s.port, s, link);
	s.sentIds.push(id);
	return "enviado";
}

// --- Recordatorios (se guardan en la base y el motor los dispara) ---

async function reminder(
	ctx: PingouContext,
	s: TurnState,
	input: { day: string; hour: string; minutes?: number; text: string; person: string },
): Promise<string> {
	const now = nowMs(ctx);
	const tz = ctx.settings.timeZone;
	const at = input.day || input.hour ? dueFromDayHour(input.day, input.hour, now, tz) : null;
	if (at === "error") {
		return "Error: no entendí el día o la hora (dia: hoy/mañana/lunes.../AAAA-MM-DD, hora: HH:MM)";
	}
	// Con una hora fija el modelo suele restar mal: si mandó minutos pero el
	// mensaje dice el día o la hora, la fecha sale del mensaje
	const fromText =
		!at && input.minutes ? whenFromText(lastHumanMessage(s.refs)?.content ?? "", now, tz) : null;
	const due = at ?? fromText ?? (input.minutes ? now + input.minutes * 60_000 : 0);
	const minutes = (due - now) / 60_000;
	if (!due || minutes < 0.5 || minutes > 43_200 || !input.text) {
		return "Error: tiene que ser entre 1 minuto y 30 días, y con un texto";
	}
	const named = input.person
		? [...s.refs.values()].find(
				(m) => !m.isBot && m.authorName.toLowerCase() === input.person.toLowerCase(),
			)
		: undefined;
	const who = named ?? lastHumanMessage(s.refs);
	if (!who) return "Error: no sé a quién recordarle";
	await ctx.repo.addReminder({
		channelId: s.channelId,
		channelName: s.channelName,
		userId: who.authorId,
		userName: who.authorName,
		text: input.text,
		dueAt: due,
		createdAt: now,
	});
	const when = new Date(due).toLocaleString("es", {
		timeZone: tz,
		weekday: "long",
		day: "numeric",
		month: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	});
	return `listo, programado para el ${when} (hora de ${tz})`;
}
