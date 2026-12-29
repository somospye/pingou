import { CONFIG } from "@/config";
import {
	type MessageRow,
	pingouRepository,
} from "@/repositories/pingouRepository";
import { wrapLinks } from "@/utils/aiReply";
import type { Refs } from "./context";
import { dueFromDayHour, whenFromText } from "./dates";
import type { ToolDef } from "./llm";
import { addNote, TRIVIAL_NOTE } from "./memory";
import { BOT_NAME } from "./prompts";
import {
	COMMON_EMOJIS,
	chatParts,
	cleanText,
	dropOtherEmojis,
	dropRepeatedFillers,
	dropSpeakerPrefix,
	nearlySame,
	type StyleState,
	styleIssue,
} from "./style";
import type { ChatPort, Incoming } from "./types";
import { packageVersion, readGithub, readUrl, runCode, searchWeb } from "./web";

const TIME_ZONE = CONFIG.AI.TIME_ZONE;
const MAX_REMINDERS = 10;

/** Estado de un turno del agente, compartido entre las herramientas. */
export interface TurnState extends StyleState {
	port: ChatPort;
	/** El mensaje que está contestando. */
	message: Incoming;
	refs: Refs;
	sentIds: string[];
	/** Lo que mandó en este turno, para saber si cumplió lo que le pidieron. */
	sentTexts: string[];
	sentFile: boolean;
	reacted: boolean;
	toolsUsed: string[];
	/** Cada línea como un mensaje aparte (en el foro va todo junto). */
	splitLines: boolean;
}

/** Pausa de "escribiendo" antes de un mensaje, como alguien que tipea rápido. */
function typingDelay(text: string): number {
	return Math.min(700 + text.length * 30, 6_000);
}

function tool(
	name: string,
	description: string,
	properties: Record<string, unknown>,
	required: string[],
): ToolDef {
	return {
		type: "function",
		function: {
			name,
			description,
			parameters: { type: "object", properties, required },
		},
	};
}

const TOOLS: ToolDef[] = [
	tool(
		"reaccionar",
		"Pone una reacción con un emoji en un mensaje.",
		{
			emoji: {
				type: "string",
				description: "Un emoji del server entre dos puntos (:KEKW:), 🔥 o 🥀",
			},
			mensaje: {
				type: "integer",
				description: "Número (#) del mensaje. Por defecto el último.",
			},
		},
		["emoji"],
	),
	tool(
		"buscar_web",
		"Busca en internet. Para noticias, versiones, precios o cualquier dato que pudo cambiar o que no sabes seguro.",
		{
			consulta: {
				type: "string",
				description:
					"Qué buscar, corto (2 a 5 palabras), en inglés para temas técnicos",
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
		'Busca en tus charlas anteriores: los mensajes donde te mencionaron o te respondieron estos últimos días, y lo que contestaste. Úsala cuando pregunten por algo que hablaron contigo ("te acuerdas...", "la otra vez...") antes de decir que no te acuerdas. Lo que la gente dijo sin mencionarte no está.',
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
		"Manda un archivo de texto o código. Úsala cuando el código pase de unas 15 líneas. Lo que quieras contar del archivo (qué hace, cómo se usa) escríbelo como mensaje en la misma respuesta.",
		{
			nombre: { type: "string", description: "Con extensión: script.py" },
			contenido: { type: "string", description: "Contenido completo" },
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
				description:
					"Número (#) del mensaje desde el que se abre. Por defecto el último.",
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
			horas: {
				type: "integer",
				description: "Cuánto dura, de 1 a 168. Por defecto 24",
			},
		},
		["pregunta", "opciones"],
	),
	tool(
		"recordatorio",
		'Programa un recordatorio: cuando llegue la hora, escribes en este canal avisándole a quien lo pidió. Para "en X minutos/horas" usa minutos; para un día y hora ("mañana a las 9", "el viernes a las 18") usa dia y hora, y la fecha se calcula sola.',
		{
			minutos: {
				type: "integer",
				description:
					"En cuántos minutos, de 1 a 43200 (30 días). Solo para plazos relativos",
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
		},
		["texto"],
	),
	tool(
		"info_server",
		"Canales reales del server con su descripción, y cuál es el de las reglas. Úsala siempre antes de decirle a alguien en qué canal preguntar algo o dónde están las reglas.",
		{},
		[],
	),
];

/** Herramientas con las que contesta, además de escribir. */
export const FINAL_TOOLS = new Set([
	"reaccionar",
	"enviar_archivo",
	"crear_hilo",
	"crear_encuesta",
]);

/** Herramientas cuyo resultado tiene que leer antes de contestar. */
export const INFO_TOOLS = new Set([
	"buscar_web",
	"leer_url",
	"buscar_historial",
	"version_paquete",
	"ejecutar_codigo",
	"leer_github",
	"info_server",
]);

/** Una línea de texto que en realidad es una herramienta mal escrita. */
export const TOOL_LINE = new RegExp(
	`^\\s*[[\`(]*(${TOOLS.map((t) => t.function.name).join("|")})\\b[\`\\s]*([:({=]|$)`,
);

/** Las herramientas disponibles; en el último paso solo puede contestar. */
export function toolsFor(onlyFinal: boolean): ToolDef[] {
	return onlyFinal
		? TOOLS.filter((t) => FINAL_TOOLS.has(t.function.name))
		: TOOLS;
}

/** Guarda en el historial algo que mandó el bot en este turno. */
async function saveOwn(
	s: TurnState,
	id: string,
	content: string,
	options: { replyTo?: string; thread?: { id: string; name: string } } = {},
) {
	const m = s.message;
	s.sentIds.push(id);
	await pingouRepository
		.saveMessage({
			id,
			channelId: options.thread?.id ?? m.channelId,
			channelName: options.thread?.name ?? m.channelName,
			userId: m.authorId,
			authorName: BOT_NAME,
			isBot: true,
			content,
			replyTo: options.replyTo ?? null,
			isPrivate: m.isPrivate,
			createdAt: new Date(),
		})
		.catch((err) => console.error("[ai] no se pudo guardar un mensaje:", err));
}

/**
 * "Escribiendo..." y después el mensaje. El primero del turno responde a quien
 * le habló y le avisa; los demás van sueltos, como en un chat.
 */
async function write(
	s: TurnState,
	text: string,
	options: {
		file?: { name: string; content: string };
		/** Cómo queda en el historial (por defecto, el texto). */
		saveAs?: string;
	} = {},
) {
	const m = s.message;
	const replyTo = s.sentIds.length ? undefined : m.id;
	await s.port.typing(m.channelId);
	await Bun.sleep(typingDelay(text));
	const id = await s.port.send(m.channelId, text, {
		replyTo,
		pingReply: !!replyTo,
		file: options.file,
	});
	await saveOwn(s, id, options.saveAs ?? text, { replyTo });
}

/** Ejecuta una herramienta y devuelve lo que va a leer el modelo. */
export async function runTool(
	name: string,
	rawArgs: string,
	s: TurnState,
): Promise<string> {
	let args: Record<string, unknown> = {};
	try {
		const parsed: unknown = rawArgs ? JSON.parse(rawArgs) : {};
		if (typeof parsed === "object" && parsed !== null) {
			args = parsed as Record<string, unknown>;
		}
	} catch {
		return "Error: los argumentos no son JSON válido";
	}
	s.toolsUsed.push(name);
	const raw = (key: string) => {
		const value = args[key];
		return typeof value === "string" ? value : "";
	};
	const str = (key: string) => raw(key).trim();
	const int = (key: string) => {
		const value = args[key];
		return typeof value === "number" ? Math.trunc(value) : undefined;
	};

	try {
		switch (name) {
			case "reaccionar":
				return await react(s, str("emoji"), int("mensaje"));
			case "buscar_web":
				return await searchWeb(str("consulta"));
			case "leer_url":
				return await readUrl(str("url"));
			case "buscar_historial":
				return await searchHistory(s, str("texto"));
			case "recordar":
				return await remember(s, str("persona"), str("nota"), int("reemplaza"));
			case "nota_personal": {
				const note = str("nota");
				if (!note) return "Error: nota vacía";
				if (TRIVIAL_NOTE.test(note)) {
					return "No guardado: que alguien preguntó algo no es una nota sobre ti ni sobre el server";
				}
				if (s.message.isPrivate) {
					return "No guardado: lo que hablan por privado no se guarda como algo del server";
				}
				const { authorId, authorName } = s.message;
				const id = await addNote(
					"self",
					note,
					{ id: authorId, name: authorName },
					{ replaceId: int("reemplaza") },
				);
				return `guardado [${id}]`;
			}
			case "enviar_archivo":
				return await sendFile(s, str("nombre"), raw("contenido"));
			case "version_paquete":
				return await packageVersion(str("ecosistema"), str("nombre"));
			case "ejecutar_codigo":
				return await runCode(str("lenguaje"), raw("codigo"));
			case "leer_github":
				return await readGithub(str("url"));
			case "crear_hilo":
				return await createThread(
					s,
					str("titulo"),
					str("texto"),
					int("mensaje"),
				);
			case "crear_encuesta": {
				const options = Array.isArray(args.opciones)
					? args.opciones.map(String)
					: [];
				return await createPoll(s, str("pregunta"), options, int("horas"));
			}
			case "recordatorio":
				return await remind(s, {
					day: str("dia"),
					hour: str("hora"),
					minutes: int("minutos"),
					text: str("texto"),
				});
			case "info_server":
				return await s.port.serverInfo(
					s.message.channelId,
					s.message.authorRoles,
				);
			default:
				return `Error: no existe la herramienta ${name}`;
		}
	} catch (error) {
		return `Error: ${error instanceof Error ? error.message : String(error)}`;
	}
}

// --- Hablar y reaccionar ---

/** Limpia el texto y revisa el estilo. Devuelve el texto o el motivo para reescribirlo. */
async function prepareText(
	s: TurnState,
	raw: string,
): Promise<{ text: string } | { issue: string }> {
	const { channelId } = s.message;
	const [anywhere, here] = await Promise.all([
		pingouRepository.botMessages({ channelId, limit: 5 }),
		pingouRepository.botMessages({ channelId, onlyHere: true, limit: 6 }),
	]);
	const human = [...s.refs.values()].filter((row) => !row.isBot);
	const names = human.map((row) => row.authorName);
	const cleaned = cleanText(
		dropSpeakerPrefix(raw, [BOT_NAME, ...names]),
		BOT_NAME,
	);
	const allowed = dropOtherEmojis(cleaned, await s.port.listEmojis(channelId));
	if (cleaned && !allowed) {
		return {
			issue:
				"No se envió: esos emojis no los usas. Solo los del server (:nombre:), 🔥 y 🥀.",
		};
	}
	const text = dropRepeatedFillers(
		allowed,
		anywhere.map((row) => row.content),
		names,
	);
	if (!text) return { issue: "Error: mensaje vacío" };
	const issue = styleIssue(
		text,
		s,
		here.map((row) => row.content),
		human.map((row) => row.content),
	);
	return issue ? { issue } : { text: wrapLinks(text) };
}

/** Manda lo que escribió. Devuelve null, o qué tiene que corregir. */
export async function sendMessage(
	s: TurnState,
	raw: string,
): Promise<string | null> {
	const prepared = await prepareText(s, raw);
	if ("issue" in prepared) return prepared.issue;
	const { text } = prepared;
	if (s.sentTexts.some((sent) => nearlySame(sent, text))) return null;
	// Cada línea sale como un mensaje aparte, con su "escribiendo..." antes
	const parts = s.splitLines ? chatParts(text) : [text];
	for (const part of parts) await write(s, part);
	s.sentTexts.push(text);
	return null;
}

async function react(
	s: TurnState,
	emoji: string,
	ref?: number,
): Promise<string> {
	const name = emoji.replace(/[\s:]/g, "");
	const wanted = name.toLowerCase();
	const server = await s.port.listEmojis(s.message.channelId);
	const found = server.find((e) => e.toLowerCase() === wanted);
	if (!found && !COMMON_EMOJIS.has(name)) {
		return `Error: usa un emoji del server (${server
			.slice(0, 40)
			.map((e) => `:${e}:`)
			.join(" ")}), 🔥 o 🥀`;
	}
	const target = ref ? s.refs.get(ref)?.id : s.message.id;
	if (!target) return "Error: no encontré ese mensaje";
	// Contestar y encima reaccionar al mismo mensaje sobra
	if (s.sentIds.length && target === s.message.id) {
		return "Omitido: ya respondiste con texto, no hace falta reaccionar además.";
	}
	await s.port.react(s.message.channelId, target, found ?? name);
	s.reacted = true;
	return "ok";
}

// --- Memoria e historial ---

async function searchHistory(s: TurnState, text: string): Promise<string> {
	const words = text
		.toLowerCase()
		.split(/\s+/)
		.filter((word) => word.length >= 3)
		.slice(0, 5);
	if (!words.length) return "Error: pon al menos una palabra de 3 letras";
	// Cada palabra puede estar en el texto o en el nombre de quien lo dijo. Si
	// con todas no hay nada, se prueba con cualquiera. No repite lo que ya ve.
	const search = (every: boolean) =>
		pingouRepository.searchMessages({
			words,
			every,
			channelId: s.message.channelId,
			excludeIds: [...s.refs.values()].map((row) => row.id),
			limit: 8,
		});
	let rows = await search(true);
	if (!rows.length && words.length > 1) rows = await search(false);
	if (!rows.length) {
		return "No encontré nada en tus charlas de estos días. Si lo dijeron sin mencionarte, no te llegó.";
	}
	return rows
		.reverse()
		.map((row: MessageRow) => {
			const date = row.createdAt.toLocaleString("es", {
				dateStyle: "short",
				timeStyle: "short",
				timeZone: TIME_ZONE,
			});
			const here = row.channelId === s.message.channelId;
			const where = here ? "aquí" : `#${row.channelName}`;
			const who = row.isBot ? `${BOT_NAME} (tú)` : row.authorName;
			return `[${date}] ${where} ${who}: ${row.content.slice(0, 250)}`;
		})
		.join("\n");
}

async function remember(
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
	const who = [...s.refs.values()].find(
		(row) => !row.isBot && row.authorName.toLowerCase() === wanted,
	);
	// Discord prohíbe armar perfiles de la gente: de terceros no se guarda nada
	if (!who) {
		return `No guardado: ${person} no está hablando contigo. Solo guardas lo que alguien te cuenta de sí mismo`;
	}
	const id = await addNote(
		"user",
		note,
		{ id: who.userId, name: who.authorName },
		{ isPrivate: s.message.isPrivate, replaceId },
	);
	return `guardado [${id}]`;
}

// --- Archivos, hilos y encuestas ---

async function sendFile(
	s: TurnState,
	name: string,
	content: string,
): Promise<string> {
	if (!name || !content.trim()) return "Error: falta el nombre o el contenido";
	const fileName = name.replace(/[^\w.-]/g, "_").slice(0, 60);
	const lines = content.split("\n").length;
	await write(s, "", {
		file: { name: fileName, content },
		saveAs: `[mandó el archivo ${fileName}, ${lines} líneas]`,
	});
	s.sentFile = true;
	return "enviado";
}

async function createThread(
	s: TurnState,
	title: string,
	text: string,
	ref?: number,
): Promise<string> {
	const m = s.message;
	if (m.isDm || m.thread) return "Error: aquí no se pueden crear hilos";
	const from = ref ? s.refs.get(ref)?.id : m.id;
	if (!from || !title || !text) {
		return "Error: falta el título, el texto o el mensaje";
	}
	const prepared = await prepareText(s, text);
	if ("issue" in prepared) return prepared.issue;
	const name = title.slice(0, 90);
	const { threadId, messageId } = await s.port.createThread(
		m.channelId,
		from,
		name,
		prepared.text,
	);
	await saveOwn(s, messageId, prepared.text, {
		thread: { id: threadId, name },
	});
	s.sentTexts.push(prepared.text);
	return "hilo creado";
}

async function createPoll(
	s: TurnState,
	question: string,
	options: string[],
	hours = 24,
): Promise<string> {
	const answers = options
		.map((option) => option.trim().slice(0, 55))
		.filter(Boolean)
		.slice(0, 6);
	if (!question || answers.length < 2) {
		return "Error: hacen falta una pregunta y al menos 2 opciones";
	}
	const id = await s.port.createPoll(
		s.message.channelId,
		question.slice(0, 300),
		answers,
		Math.min(168, Math.max(1, hours)),
	);
	await saveOwn(
		s,
		id,
		`[creó la encuesta "${question}": ${answers.join(", ")}]`,
	);
	return "encuesta creada";
}

// --- Recordatorios (se guardan en la base y los dispara index.ts) ---

async function remind(
	s: TurnState,
	input: { day: string; hour: string; minutes?: number; text: string },
): Promise<string> {
	const m = s.message;
	const now = Date.now();
	const at =
		input.day || input.hour
			? dueFromDayHour(input.day, input.hour, now, TIME_ZONE)
			: null;
	if (at === "error") {
		return "Error: no entendí el día o la hora (dia: hoy/mañana/lunes.../AAAA-MM-DD, hora: HH:MM)";
	}
	// Con una hora fija el modelo suele restar mal: si mandó minutos pero el
	// mensaje dice el día o la hora, la fecha sale del mensaje
	const fromText =
		!at && input.minutes ? whenFromText(m.content, now, TIME_ZONE) : null;
	const due =
		at ?? fromText ?? (input.minutes ? now + input.minutes * 60_000 : 0);
	const minutes = (due - now) / 60_000;
	if (minutes < 0.5 || minutes > 43_200 || !input.text) {
		return "Error: tiene que ser entre 1 minuto y 30 días, y con un texto";
	}
	if ((await pingouRepository.countReminders(m.authorId)) >= MAX_REMINDERS) {
		return `Error: ya tiene ${MAX_REMINDERS} recordatorios pendientes, no caben más`;
	}
	await pingouRepository.addReminder({
		channelId: m.channelId,
		channelName: m.channelName,
		isPrivate: m.isPrivate,
		userId: m.authorId,
		text: input.text.slice(0, 300),
		dueAt: new Date(due),
	});
	const when = new Date(due).toLocaleString("es", {
		timeZone: TIME_ZONE,
		weekday: "long",
		day: "numeric",
		month: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	});
	return `listo, programado para el ${when} (hora de ${TIME_ZONE})`;
}
