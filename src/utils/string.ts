export type TemplatePrimitive = string | number | boolean | undefined | null;

/**
 * Tagged template that trims indentation and surrounding blank lines without
 * collapsing intentional blank lines.
 */
export function cleanString(strings: TemplateStringsArray, ...values: TemplatePrimitive[]): string {
	const raw = strings.reduce((result, part, index) => result + part + (values[index] ?? ""), "");
	const lines = raw.replaceAll("\r\n", "\n").split("\n");
	const nonEmpty = lines.filter((line) => line.trim().length > 0);
	const indent = Math.min(
		...nonEmpty.map((line) => line.length - line.trimStart().length),
		Number.POSITIVE_INFINITY,
	);
	const dedented = lines
		.map((line) => (Number.isFinite(indent) ? line.slice(indent) : line))
		.join("\n");
	return dedented.replace(/^\n+|\n+$/g, "").trimEnd();
}
