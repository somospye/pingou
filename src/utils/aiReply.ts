const DISCORD_MAX_LENGTH = 2000;
const FENCE_MARGIN = 40;

/**
 * Splits a message into <= 2000 UTF-16 units chunks. Iterates by code point so
 * an emoji is never cut in half; closes and reopens code fences across chunks.
 */
export function splitForDiscord(text: string, max = DISCORD_MAX_LENGTH): string[] {
	const limit = max - FENCE_MARGIN;
	const lines = text
		.split("\n")
		.flatMap((line) => (line.length <= limit ? [line] : splitLongLine(line, limit)));

	const chunks: string[] = [];
	let current = "";
	let openFence: string | null = null;

	for (const line of lines) {
		const candidate = current ? `${current}\n${line}` : line;
		if (candidate.length > limit && current.trim()) {
			chunks.push(openFence ? `${current}\n\`\`\`` : current);
			current = openFence ? `${openFence}\n${line}` : line;
		} else {
			current = candidate;
		}
		if (line.trimStart().startsWith("```")) {
			openFence = openFence ? null : line.trim();
		}
	}

	if (current.trim()) chunks.push(current);
	return chunks;
}

function splitLongLine(line: string, limit: number): string[] {
	const chars = [...line];
	const parts: string[] = [];
	for (let index = 0; index < chars.length; index += limit) {
		parts.push(chars.slice(index, index + limit).join(""));
	}
	return parts.length > 0 ? parts : [""];
}

/** Removes [N] citations and prevents Discord link previews, preserving code. */
export function cleanAiText(text: string): string {
	return text
		.split(/(```[\s\S]*?```|`[^`\n]*`)/)
		.map((part, index) => {
			if (index % 2 === 1) return part;
			return part
				.replace(/ ?\[\d+\](?:\[\d+\])*(?!\()/g, "")
				.replace(/\]\((https?:\/\/[^\s)>]+)\)/g, "](<$1>)")
				.replace(/(^|[^<(\w])(https?:\/\/[^\s<>()]+?)([.,;:!?]*)(?=\s|$)/gm, "$1<$2>$3");
		})
		.join("");
}

export function withSingleSource(text: string, sourceUrls?: readonly string[]): string {
	if (sourceUrls?.length !== 1) return text;
	return `${text}\n-# Fuente: <${sourceUrls[0]}>`;
}

export { DISCORD_MAX_LENGTH };

const TYPING_INTERVAL_MS = 8_000;
const TYPING_MAX_MS = 2 * 60_000;

export function startTyping(
	client: { channels: { typing(channelId: string): Promise<unknown> } },
	channelId: string,
): () => Promise<void> {
	let pending: Promise<unknown> = Promise.resolve();
	const send = (): void => {
		pending = client.channels.typing(channelId).catch(() => {});
	};
	send();
	const timer = setInterval(send, TYPING_INTERVAL_MS);
	const safety = setTimeout(() => clearInterval(timer), TYPING_MAX_MS);
	return async () => {
		clearInterval(timer);
		clearTimeout(safety);
		await pending;
	};
}
