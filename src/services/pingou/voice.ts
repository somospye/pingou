import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { MessageRow } from "@/repositories/pingouRepository";
import { ANCHOR_LINES, LENGTH_STATS, type LengthStats } from "./prompts";

/** Trozo de una charla real del server, con los nombres cambiados. */
export interface VoiceExample {
	situacion: string;
	canal: string;
	lineas: string[];
}

/**
 * Charlas reales del server para que copie el largo y el ritmo. No van al
 * repo: el archivo `ejemplos.json` se pone a mano en `AI_DATA_DIR` del host.
 * Sin él, el bot funciona igual con su personalidad y la guía.
 */
export function loadExamples(dataDir: string): VoiceExample[] {
	const file = join(dataDir, "ejemplos.json");
	if (!existsSync(file)) return [];
	try {
		const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
		if (!Array.isArray(parsed)) return [];
		return parsed.filter(
			(item): item is VoiceExample =>
				typeof item === "object" &&
				item !== null &&
				typeof item.situacion === "string" &&
				typeof item.canal === "string" &&
				Array.isArray(item.lineas),
		);
	} catch {
		return [];
	}
}

// "💬┊chat-offtopic" y "offtopic" son el mismo canal
export function sameChannel(a: string, b: string): boolean {
	const clean = (s: string) =>
		s
			.toLowerCase()
			.replace(/[^\p{L}\d]+/gu, " ")
			.replace(/\bchat\b/g, "")
			.trim();
	const x = clean(a);
	const y = clean(b);
	return !!x && !!y && (x.includes(y) || y.includes(x));
}

/** Qué está pasando en la charla, con reglas simples (sin gastar llamadas). */
export function guessSituation(rows: MessageRow[]): string {
	const text = rows
		.filter((m) => !m.isBot)
		.slice(-3)
		.map((m) => m.content.toLowerCase())
		.join("\n");
	if (
		/triste|deprimid|ansiedad|no puedo m[aá]s|reprob|me echaron|dejar la carrera|me siento mal|estoy mal/.test(
			text,
		)
	)
		return "alguien_mal";
	if (
		/consegu[ií]|me aceptaron|aprob[eé]|termin[eé]|logr[eé]|primer trabajo|me contrataron|cumplo/.test(
			text,
		)
	)
		return "noticia";
	if (
		/```|error|exception|no (me )?funciona|alguien sabe|c[oó]mo (hago|se hace|puedo)|ayuda|\?/.test(
			text,
		)
	)
		return "ayuda";
	if (/mejor que| vs |opinan|qu[eé] piensan|prefieren|est[aá] sobrevalorad/.test(text))
		return "debate";
	if (/j[aeij]{3,}|xd|kekw|lol|😂|🤣|💀/.test(text)) return "chiste";
	return "charla";
}

function shuffle<T>(items: T[], random: () => number): T[] {
	return items
		.map((item) => [random(), item] as const)
		.sort((a, b) => a[0] - b[0])
		.map(([, item]) => item);
}

/**
 * 4 fragmentos para este turno: 2 de la misma situación, 1 del mismo canal y
 * 1 cualquiera. Cambian en cada turno para que no copie siempre los mismos.
 */
export function pickExamples(
	all: VoiceExample[],
	channelName: string,
	situation: string,
	random: () => number = Math.random,
): string[] {
	if (!all.length) return [];
	const picked = new Set<VoiceExample>();
	for (const example of shuffle(
		all.filter((e) => e.situacion === situation),
		random,
	).slice(0, 2)) {
		picked.add(example);
	}
	const fromChannel = shuffle(
		all.filter((e) => sameChannel(e.canal, channelName) && !picked.has(e)),
		random,
	)[0];
	if (fromChannel) picked.add(fromChannel);
	for (const example of shuffle(
		all.filter((e) => !picked.has(e)),
		random,
	)) {
		if (picked.size >= 4) break;
		picked.add(example);
	}
	return [...picked].map(
		(e) => `#${e.canal.replace(/^.*┊/, "")} (${e.situacion})\n${e.lineas.join("\n")}`,
	);
}

function lengthStats(channelName: string): LengthStats {
	const key = Object.keys(LENGTH_STATS.channels).find((name) => sameChannel(name, channelName));
	return (key && LENGTH_STATS.channels[key]) || LENGTH_STATS.total;
}

/** Recordatorio corto que va al final, después del historial. */
export function anchor(channelName: string): string {
	const stats = lengthStats(channelName);
	const lines = [
		...ANCHOR_LINES,
		`aquí un mensaje típico tiene unos ${stats.median} caracteres y casi nunca pasa de ${stats.p90}: si te extiendes, que sea porque hace falta (código, una explicación que te pidieron)`,
	];
	return `<recuerda>\n${lines.map((line) => `- ${line}`).join("\n")}\n</recuerda>`;
}
