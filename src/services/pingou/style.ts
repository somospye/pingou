/**
 * Filtros de estilo antes de enviar: lo que delata a un bot (muletillas de
 * asistente, la misma palabra en cada mensaje, frases repetidas) se limpia o
 * se le pide que lo reescriba.
 */

// Formas de voseo comunes. Lista cerrada para no confundir futuros como "podrá".
export const VOSEO =
	/(?<!\p{L})(vos|sos|tenés|tenes|querés|queres|podés|podes|sabés|hacés|decís|venís|leés|usás|andá|mirá|fijate|poné|probá|usá|hacé|decime|contame|avisame|pasame|mandame|mandales|instalá|instalalo|revisá|revisalo|chequeá|chequealo|agregá|corré|cerrá|borrá|probalo|tomá|dejá|imaginate|pasá|mandá|mostrá|subí|decí|necesitás|adaptás|adaptalo|ponés|instalás|buscás|mirás|probás|entendés|armás|cambiás|agregás|borrás|abrís|escribís|corrés|tirás|vení|leé|leelo|corrélo|llamás|pensás|sentís|seguís|vivís|comés|jugás|estudiás|trabajás|programás|conocés|parecés|salís|volvés|hablás|pasás|dejás|llegás|empezás|terminás|preferís|elegís|buscala|buscalo|hacela|mirala|contala|tirala|tiralo|andate|esperá|contá|usalo|usala|hacelo|miralo|pasalo|ponelo|ponela|dejalo|decile|contale|mandalo|borralo|agregalo|cambialo|sacalo|abrilo|cerralo|instalala|subilo|bajalo|copialo|pegalo|guardalo|correlo|escribilo|probala|fijense|tenelo|mostrame|mostralo|mostrala|mostrámelo|pasámelo|mandámelo|decilo|explicá|preguntá|guardá|copiá|pegá|bajá|actualizá|reiniciá|ejecutá|compilá|commitá|commiteá|mergeá|evitá|tratá|intentá|aprendé|empezá|pensá|arrancá|olvidate|acordate|preocupate|quedate|resolvé|resolvelo)(?!\p{L})/iu;

// Muletillas de jerga: bien de vez en cuando, insoportables en cada mensaje
const FILLERS = [
	"xd",
	"we",
	"wey",
	"bro",
	"jaja",
	"jsjs",
	"kekw",
	"crack",
	"socio",
	"carnal",
	"papu",
];

const PHRASE_WORDS = 5;

function escapeRegex(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Limpia las muletillas de asistente que se le escapan al modelo. */
export function cleanText(raw: string, botName: string): string {
	return (
		raw
			.trim()
			// El nombre del bot al principio, como en un guion
			.replace(
				new RegExp(`^${escapeRegex(botName)}\\s*(\\(tú\\))?:\\s*`, "i"),
				"",
			)
			// Arranques de asistente
			.replace(
				/^(¡?claro( que sí)?!?|¡?buena pregunta!?|¡?excelente pregunta!?|¡?por supuesto!?|¡?entendido!?)[,.!\s]*/i,
				"",
			)
			// Cierres de asistente
			.replace(
				/\s*(¡?espero que (te|les) (sirva|ayude)[^.!?\n]*[.!]?|¿(hay )?(algo más|en qué más)[^?\n]*\?|no dudes en [^.!?\n]*[.!]?|si tienes (más|alguna|otra)s? (preguntas?|dudas?)[^.!?\n]*[.!]?|¿(quieres|te gustaría) que te (explique|ayude|muestre|dé|pase|cuente)[^?\n]*\?|[.,]?\s*(y )?(me )?(dices|decís|avisas|avisás|cuentas|contás) si (quieres|querés|necesitas|necesitás)[^.!?\n]*[.!?]?|[.,]?\s*si (quieres|querés|necesitas|necesitás) (algo más|otra cosa|que te)[^.!?\n]*[.!?]?)\s*$/i,
				"",
			)
			// Títulos de markdown
			.replace(/^#{1,6}\s+/gm, "")
			// Guiones largos, típicos de texto de IA: en un chat van comas
			.replace(/\s*[—–]\s*/g, ", ")
			// En el chat casi nadie abre con ¿ o ¡
			.replace(/[¿¡]/g, "")
			.trim()
	);
}

/** Los únicos emojis normales que usa; los demás son los del server. */
export const COMMON_EMOJIS: ReadonlySet<string> = new Set(["🔥", "🥀"]);

/** Deja solo los emojis que usa (`server` y COMMON_EMOJIS), sin tocar el código. */
export function dropOtherEmojis(text: string, server: string[]): string {
	const names = new Set(server.map((name) => name.toLowerCase()));
	return text
		.split(/(```[\s\S]*?```|`[^`\n]*`)/)
		.map((part, i) => {
			// Las partes impares son código
			if (i % 2 === 1) return part;
			return part
				.replace(
					/[ \t]*(\p{RGI_Emoji}|\p{Emoji_Presentation})/gv,
					(match, emoji: string) => (COMMON_EMOJIS.has(emoji) ? match : ""),
				)
				.replace(
					/[ \t]*(?<!<a?|\w):([a-z]\w{1,31}):(?!\w)/gi,
					(match, name: string) => (names.has(name.toLowerCase()) ? match : ""),
				);
		})
		.join("")
		.trim();
}

/** "tomi: te falta..." → "te falta...": a veces copia el formato del historial. */
export function dropSpeakerPrefix(text: string, speakers: string[]): string {
	const match = text.match(/^\s*([\p{L}\d_.-]{2,32}):\s+/u);
	if (!match?.[1]) return text;
	const name = match[1].toLowerCase();
	return speakers.some((speaker) => speaker.toLowerCase() === name)
		? text.slice(match[0].length)
		: text;
}

/** Dos mensajes que dicen casi lo mismo (a veces repite la confirmación). */
export function nearlySame(a: string, b: string): boolean {
	const words = (text: string) =>
		new Set(
			text
				.toLowerCase()
				.replace(/[^\p{L}\p{N}\s]/gu, " ")
				.split(/\s+/)
				.filter((word) => word.length > 2 || /\d/.test(word)),
		);
	const first = words(a);
	const second = words(b);
	if (!first.size || !second.size) return a.trim() === b.trim();
	let shared = 0;
	for (const word of first) if (second.has(word)) shared++;
	return shared / Math.min(first.size, second.size) >= 0.7;
}

/**
 * Si una muletilla ya salió en alguno de sus últimos 5 mensajes, la quita del
 * nuevo. Y si ya nombró a alguien en sus últimos 3, quita el ", nombre". El
 * modelo se engancha con una palabra y la mete en todo, que es justo lo que
 * delata a un bot.
 */
export function dropRepeatedFillers(
	text: string,
	recentOwn: string[],
	peopleNames: string[],
): string {
	const recent = recentOwn.map((message) => message.toLowerCase());
	let out = text;
	for (const word of FILLERS) {
		const re = new RegExp(`(?<!\\p{L})${word}(?!\\p{L})`, "iu");
		if (!re.test(out) || !recent.some((message) => re.test(message))) continue;
		out = out
			.replace(new RegExp(`[, \\t]*:${word}:[, \\t]*`, "giu"), " ")
			.replace(
				new RegExp(`[, \\t]*(?<!\\p{L})${word}(?!\\p{L})[, \\t]*`, "giu"),
				" ",
			)
			.replace(/[ \t]{2,}/g, " ")
			.replace(/ +\n|\n +/g, "\n")
			// "no está, jaja. y..." → "no está. y..."
			.replace(/ +([.,;!?])(?=\s|$)/g, "$1")
			.trim();
	}

	// Un emoji en cada mensaje también delata: si ya salió hace poco, fuera
	const emojis = [
		...[...out.matchAll(/:\w{2,32}:/g)].map((match) => match[0].toLowerCase()),
		...[...COMMON_EMOJIS].filter((emoji) => out.includes(emoji)),
	];
	for (const emoji of new Set(emojis)) {
		if (!recent.some((message) => message.includes(emoji))) continue;
		out = out
			.replace(new RegExp(`[ \\t]*${emoji}`, "gi"), "")
			.replace(/[ \t]{2,}/g, " ")
			.trim();
	}

	const fullNames = [...new Set(peopleNames.map((name) => name.toLowerCase()))];
	// También apodos: "seba" por "sebastian" (palabras que son el comienzo de un nombre)
	const words = out.toLowerCase().match(/\p{L}{4,}/gu) ?? [];
	const names = new Set([
		...fullNames,
		...words.filter((word) =>
			fullNames.some((name) => name !== word && name.startsWith(word)),
		),
	]);
	for (const name of names) {
		if (name.length < 3) continue;
		const escaped = escapeRegex(name);
		const re = new RegExp(`(?<!\\p{L})${escaped}(?!\\p{L})`, "iu");
		if (
			!re.test(out) ||
			!recent.slice(0, 3).some((message) => re.test(message))
		)
			continue;
		const stripped = out
			.replace(
				new RegExp(`[,\\s]+${escaped}(?!\\p{L})(?=[\\s.!?]*$)`, "iu"),
				"",
			)
			.replace(new RegExp(`^${escaped}(?!\\p{L})[,\\s]+`, "iu"), "")
			.trim();
		if (stripped) out = stripped;
	}
	return out;
}

/** Palabras de un mensaje, sin el código (el código sí puede repetirse). */
function wordsOf(text: string): string[] {
	return text
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/`[^`]*`/g, " ")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}\s]/gu, " ")
		.split(/\s+/)
		.filter(Boolean);
}

function phrasesOf(messages: string[]): Set<string> {
	const phrases = new Set<string>();
	for (const message of messages) {
		const w = wordsOf(message);
		for (let i = 0; i + PHRASE_WORDS <= w.length; i++) {
			phrases.add(w.slice(i, i + PHRASE_WORDS).join(" "));
		}
	}
	return phrases;
}

/**
 * Cinco palabras seguidas que ya dijo en sus últimos mensajes del canal. Lo
 * que la gente misma dijo en la charla no cuenta: repetir el apodo que le
 * pidieron o el nombre de un error es normal, no un tic de bot.
 */
function repeatedPhrase(
	text: string,
	recentOwn: string[],
	saidByPeople: string[] = [],
): string | null {
	const words = wordsOf(text);
	if (words.length < PHRASE_WORDS) return null;
	const said = phrasesOf(recentOwn);
	const theirs = phrasesOf(saidByPeople);
	for (let i = 0; i + PHRASE_WORDS <= words.length; i++) {
		const phrase = words.slice(i, i + PHRASE_WORDS).join(" ");
		if (said.has(phrase) && !theirs.has(phrase)) return phrase;
	}
	return null;
}

const LIST_ITEM = /^\s*([-*•]|\d+[.)])\s/;

/**
 * Un mensaje con saltos de línea, partido como lo mandaría una persona: un
 * mensaje por línea. Los bloques de código y las listas van enteros, y como
 * mucho `max` partes (lo que sobra se junta en la última).
 */
export function chatParts(text: string, max = 4): string[] {
	const parts: string[] = [];
	let code: string[] | null = null;
	let inList = false;
	for (const line of text.split("\n")) {
		if (code) {
			code.push(line);
			if (line.includes("```")) {
				parts.push(code.join("\n"));
				code = null;
			}
			continue;
		}
		const fences = line.match(/```/g)?.length ?? 0;
		if (fences % 2 === 1) {
			code = [line];
			inList = false;
			continue;
		}
		if (!line.trim()) {
			inList = false;
			continue;
		}
		const item = LIST_ITEM.test(line);
		if (item && inList && parts.length)
			parts[parts.length - 1] += `\n${line.trimEnd()}`;
		else parts.push(item ? line.trimEnd() : line.trim());
		inList = item;
	}
	if (code) parts.push(code.join("\n"));
	if (parts.length <= max) return parts;
	return [...parts.slice(0, max - 1), parts.slice(max - 1).join("\n")];
}

/** Estado de los avisos de estilo dentro de un turno. */
export interface StyleState {
	allowVos: boolean;
	vosWarnings: number;
	repeatWarned: boolean;
}

/**
 * Lo que obliga a reescribir antes de enviar. Devuelve el motivo (que lee el
 * modelo) o null si está bien.
 */
export function styleIssue(
	text: string,
	state: StyleState,
	recentInChannel: string[],
	saidByPeople: string[] = [],
): string | null {
	// El modelo tiende a hablar de vos: si nadie en la charla lo usa, que lo reescriba
	const vos = text.match(VOSEO);
	if (vos && !state.allowVos && state.vosWarnings < 2) {
		// Hasta dos veces por turno; después se envía igual para no trabarlo
		state.vosWarnings++;
		return `No se envió: usaste vos ("${vos[0]}"). Aquí se habla de tú: reescribe el mensaje con tú ("pon", "instálalo", "quieres", "mira").`;
	}
	// A veces se le cuelan palabras en chino o japonés
	const foreign = text.match(/[぀-ヿ㐀-鿿가-힯]+/g);
	if (foreign) {
		return `No se envió: se te colaron caracteres de otro idioma (${foreign.join(" ")}). Reescribe el mensaje en español.`;
	}
	// Repetir tal cual una frase suya de hace un rato suena a bot (una vez por turno)
	const echo = state.repeatWarned
		? null
		: repeatedPhrase(text, recentInChannel, saidByPeople);
	if (echo) {
		state.repeatWarned = true;
		return `No se envió: repetiste tal cual algo que ya dijiste hace poco ("${echo}"). Vuelve a mandar el mensaje completo diciéndolo con otras palabras (no mandes solo una parte).`;
	}
	return null;
}
