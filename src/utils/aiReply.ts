const DISCORD_MAX_LENGTH = 2000;

/**
 * Divide una respuesta en mensajes de hasta 2000 caracteres. Corta por
 * líneas y, si un bloque de código queda partido, lo cierra al final del
 * mensaje y lo vuelve a abrir (con el mismo lenguaje) en el siguiente.
 */
export function splitForDiscord(
	text: string,
	max = DISCORD_MAX_LENGTH,
): string[] {
	// Margen para cerrar y reabrir un bloque de código (```lenguaje)
	const limit = max - 40;
	const lines = text
		.split("\n")
		.flatMap((line) =>
			line.length <= limit
				? [line]
				: (line.match(new RegExp(`[\\s\\S]{1,${limit}}`, "g")) ?? [line]),
		);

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

/**
 * Envuelve los links en <> para que Discord no genere vistas previas (también
 * los de [texto](url)). El código queda como está.
 */
export function wrapLinks(text: string): string {
	return text
		.split(/(```[\s\S]*?```|`[^`\n]*`)/)
		.map((part, i) => {
			// Las partes impares son bloques o fragmentos de código
			if (i % 2 === 1) return part;
			return part
				.replace(/\]\((https?:\/\/[^\s)>]+)\)/g, "](<$1>)")
				.replace(
					/(^|[^<(\w])(https?:\/\/[^\s<>()]+?)([.,;:!?]*)(?=\s|$)/gm,
					"$1<$2>$3",
				);
		})
		.join("");
}
