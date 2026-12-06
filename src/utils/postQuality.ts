export type PostQuality = "vague" | "specific" | "unclear";

export interface PostContent {
	title: string;
	body?: string;
}

const GENERIC_TITLE =
	/^(?:ayuda|duda|consulta|pregunta|problema|urgente|help|no funciona|no sé|nose|socorro)\b/i;

const QUESTION =
	/(?:[?¿]|\b(?:qué|que|cómo|como|por qué|porque|cuál|cual|cuáles|cuales|dónde|donde|cuándo|cuando|quién|quien|puedo|debo|sirve|funciona)\b)/i;

const TECHNOLOGY =
	/\b(?:js|javascript|ts|typescript|python|java|kotlin|rust|golang|go|c#|c\+\+|php|ruby|swift|dart|react|vue|angular|svelte|next(?:\.js)?|nuxt|node(?:\.js)?|bun|deno|express|nestjs|django|flask|fastapi|laravel|spring|docker|kubernetes|postgres(?:ql)?|mysql|sqlite|mongodb|redis|git|linux|windows|nginx|aws|azure|gcp|tailwind|css|html|api|http|json|vite|webpack|prisma|drizzle|supabase|firebase)\b/i;

const CONCRETE_DETAIL =
	/\b(?:versión|version|error|excepción|exception|traceback|stack ?trace|log|línea|line|archivo|file|comando|command|función|function|variable|puerto|port|status|http \d{3}|ts\d+|e\d+)\b/i;

const CODE_OR_ERROR =
	/```|`[^`]+`|Traceback \(most recent call last\)|\b[A-Z]\w*(?:Error|Exception):/;

/**
 * Classifies how actionable a forum post is. It deliberately ignores length:
 * a two-word title with an error code is specific, and a long paragraph with
 * no concrete detail is vague.
 */
export function classifyPost(post: PostContent): PostQuality {
	const title = post.title.trim();
	const body = post.body?.trim() ?? "";
	const text = `${title}\n${body}`.trim();
	if (!text) return "unclear";

	let signals = 0;
	if (QUESTION.test(text)) signals += 1;
	if (TECHNOLOGY.test(text)) signals += 1;
	if (CONCRETE_DETAIL.test(text)) signals += 2;
	if (CODE_OR_ERROR.test(text)) signals += 2;
	if (body.length > 0) signals += 1;

	if (GENERIC_TITLE.test(title) && signals < 3) return "vague";
	if (signals >= 2) return "specific";
	if (signals === 1) return "unclear";
	return "vague";
}

export function isVaguePost(post: PostContent): boolean {
	return classifyPost(post) === "vague";
}
