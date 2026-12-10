import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "@/core/logger";

/**
 * Emojis de la aplicación (íconos de Lucide en `assets/emojis`). El valor es
 * el respaldo en Unicode que se usa mientras el emoji no esté subido, por
 * ejemplo en los tests o si falla la sincronización al arrancar.
 */
export const EMOJIS = {
	ban: "🔨",
	kick: "👢",
	mute: "🔇",
	voicemute: "🔈",
	warn: "⚠️",
	restrict: "🚫",
	revoke: "✅",
	success: "✅",
	error: "❌",
	info: "ℹ️",
	user: "👤",
	mod: "🛡️",
	clock: "⏱️",
	reason: "💬",
	case: "#️⃣",
	star: "⭐",
	trophy: "🏆",
	repup: "📈",
	repdown: "📉",
	rep: "✨",
	job: "💼",
	money: "💵",
	contact: "✉️",
	checklist: "📋",
	forum: "💬",
	move: "📂",
	vote: "🗳️",
	trash: "🗑️",
	lock: "🔒",
	report: "🚩",
	link: "🔗",
	invite: "📨",
	users: "👥",
	chart: "📊",
	cpu: "🧠",
	ram: "💾",
	disk: "💽",
	server: "🖥️",
	ping: "📶",
	bump: "🔔",
	idea: "💡",
	calendar: "📅",
	skull: "💀",
	key: "🔑",
} as const;

export type EmojiName = keyof typeof EMOJIS;

export const EMOJI_DIR = "assets/emojis";

const ids = new Map<EmojiName, string>();

const isEmojiName = (name: string): name is EmojiName => Object.hasOwn(EMOJIS, name);

/** Markup del emoji de la aplicación, o su respaldo en Unicode. */
export function emoji(name: EmojiName): string {
	const id = ids.get(name);
	return id ? `<:${name}:${id}>` : EMOJIS[name];
}

/** Para tests: vuelve a los respaldos en Unicode. */
export function resetEmojis(): void {
	ids.clear();
}

export interface AppEmojiApi {
	list(): Promise<Array<{ id: string; name: string }>>;
	create(name: string, image: Buffer): Promise<{ id: string; name: string }>;
}

/**
 * Sube los emojis de `dir` que la aplicación todavía no tiene y guarda los
 * IDs. Cada aplicación (bot de prueba y bot real) tiene los suyos, por eso se
 * resuelven al arrancar en lugar de fijarlos en la configuración. Si algo
 * falla, el emoji afectado sigue usando su respaldo en Unicode.
 */
export async function syncAppEmojis(
	api: AppEmojiApi,
	logger: Logger,
	dir = EMOJI_DIR,
): Promise<{ uploaded: string[]; failed: string[] }> {
	const uploaded: string[] = [];
	const failed: string[] = [];

	const existing = await api.list();
	for (const item of existing) {
		if (isEmojiName(item.name)) ids.set(item.name, item.id);
	}

	const files = await readdir(dir).catch(() => [] as string[]);
	for (const file of files) {
		if (!file.endsWith(".png")) continue;
		const name = file.slice(0, -4);
		if (!isEmojiName(name) || ids.has(name)) continue;
		try {
			const created = await api.create(name, await readFile(path.join(dir, file)));
			ids.set(name, created.id);
			uploaded.push(name);
		} catch (error) {
			failed.push(name);
			logger.warn({ error, name }, "failed to upload app emoji");
		}
	}
	return { uploaded, failed };
}
