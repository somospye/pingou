import { CONFIG } from "@/config";
import { shortError } from "./llm";
import type { PingouContext } from "./settings";

/**
 * Adjuntos que no son imágenes: audios (mensajes de voz incluidos) y
 * archivos de texto, código o PDF.
 */

const TEXT_EXT =
	/\.(txt|md|log|json|ya?ml|toml|ini|cfg|conf|csv|tsv|xml|html?|css|s[ac]ss|js|jsx|mjs|cjs|ts|tsx|py|ipynb|java|kt|kts|c|h|cpp|cc|hpp|cs|go|rs|rb|php|swift|sql|sh|bash|zsh|ps1|bat|lua|dart|vue|svelte|r|scala|ex|exs|hs|dockerfile|gradle|makefile)$/i;
// Formatos que Whisper en Groq acepta tal cual (los mensajes de voz de Discord son ogg)
const GROQ_AUDIO = /\.(flac|mp3|mp4|mpeg|mpga|m4a|ogg|oga|opus|wav|webm)$/i;
const AUDIO_EXT = /\.(ogg|oga|opus|mp3|m4a|aac|wav|webm|flac|amr|3gp|wma|mka|caf|aiff?)$/i;

export function isAudio(name: string, contentType?: string | null): boolean {
	return !!contentType?.startsWith("audio/") || AUDIO_EXT.test(name) || /voice-message/i.test(name);
}

export function isTextFile(name: string, contentType?: string | null): boolean {
	// Nunca se leen archivos .env: suelen tener claves
	if (/(^|\.)env(\.|$)/i.test(name)) return false;
	return (
		!!contentType?.startsWith("text/") ||
		!!contentType?.includes("json") ||
		TEXT_EXT.test(name) ||
		/^(dockerfile|makefile)$/i.test(name)
	);
}

export function isPdf(name: string, contentType?: string | null): boolean {
	return contentType === "application/pdf" || /\.pdf$/i.test(name);
}

/**
 * Transcribe un audio con Whisper en Groq (solo si hay GROQ_API_KEY).
 * Devuelve null si no se pudo o si el formato no lo acepta.
 */
export async function transcribe(
	ctx: Pick<PingouContext, "settings" | "fetcher" | "logger">,
	name: string,
	data: Uint8Array,
): Promise<string | null> {
	const key = ctx.settings.groqKey;
	if (!key || data.byteLength > CONFIG.AI.ATTACHMENTS.MAX_AUDIO_BYTES) return null;
	// "voice-message.ogg" o sin extensión: los mensajes de voz son ogg/opus
	const fileName = GROQ_AUDIO.test(name) ? name : `${name.replace(/\.\w+$/, "")}.ogg`;
	const form = new FormData();
	form.append("file", new Blob([data]), fileName);
	form.append("model", "whisper-large-v3-turbo");
	form.append("language", "es");
	form.append("response_format", "json");
	try {
		const response = await ctx.fetcher("https://api.groq.com/openai/v1/audio/transcriptions", {
			method: "POST",
			headers: { Authorization: `Bearer ${key}` },
			body: form,
			signal: AbortSignal.timeout(60_000),
		});
		if (!response.ok) throw new Error(`Groq ${response.status}`);
		const text = ((await response.json()) as { text?: string }).text?.trim();
		return text || null;
	} catch (error) {
		ctx.logger.warn({ error: shortError(error) }, "audio transcription failed");
		return null;
	}
}

/** Texto de un archivo adjunto (código, log, PDF), recortado para no llenar el prompt. */
export async function fileText(
	name: string,
	data: Uint8Array,
	contentType?: string | null,
): Promise<string | null> {
	try {
		let text: string;
		if (isPdf(name, contentType)) {
			const { extractText, getDocumentProxy } = await import("unpdf");
			const pdf = await getDocumentProxy(data);
			const result = await extractText(pdf, { mergePages: true });
			text = Array.isArray(result.text) ? result.text.join("\n") : result.text;
		} else {
			text = new TextDecoder().decode(data);
		}
		text = text.trim();
		if (!text) return null;
		const max = CONFIG.AI.ATTACHMENTS.MAX_TEXT_CHARS;
		return text.length > max ? `${text.slice(0, max)}\n[... recortado, el archivo sigue]` : text;
	} catch {
		return null;
	}
}
