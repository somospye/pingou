import type { Card, RawComponent } from "@/discord/cards";

/** JSON plano de los componentes de una tarjeta. */
export function cardJson(card: Pick<Card, "components">): RawComponent[] {
	return card.components.map((component) => component.toJSON() as unknown as RawComponent);
}

function collectText(components: readonly RawComponent[], out: string[]): string[] {
	for (const component of components) {
		if (typeof component.content === "string") out.push(component.content);
		if (component.components) collectText(component.components, out);
	}
	return out;
}

/** Todo el texto visible de una tarjeta o de un payload con `components`. */
export function cardText(card: Pick<Card, "components"> | { components?: unknown[] }): string {
	const components = (card.components ?? []).map((component) =>
		typeof (component as { toJSON?: unknown }).toJSON === "function"
			? (component as { toJSON(): RawComponent }).toJSON()
			: (component as RawComponent),
	);
	return collectText(components, []).join("\n");
}

export function cardColor(card: Pick<Card, "components">): number | undefined {
	return cardJson(card)[0]?.accent_color as number | undefined;
}
