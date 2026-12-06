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
	/\b(?:versión|version|error|excepción|exception|traceback|stack ?trace|log|línea|line|archivo|file|comando|command|función|function|variable|puerto|port|status|http \d{3}|ts\d+|e\d+|\d+\.\d+)\b|\b(?:no funciona|no me funciona|me sale|esperaba|debería|en vez de|actualmente|intenté|probé)\b/i;

const CODE_OR_ERROR =
	/```|`[^`]+`|Traceback \(most recent call last\)|\b[A-Z]\w*(?:Error|Exception):/;

const EFFORT =
	/\b(?:intenté|probé|hice|esperaba|debería|actualmente|resultado|en vez de|no me da|me sale|ya revisé)\b/i;

const LINKS = /https?:\/\/(?:github|gitlab|bitbucket|stackoverflow|codesandbox|replit)\.\S+/i;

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

	const genericTitle = GENERIC_TITLE.test(title);
	if (
		genericTitle &&
		!TECHNOLOGY.test(text) &&
		!CODE_OR_ERROR.test(text) &&
		!LINKS.test(text) &&
		!/\d/.test(text)
	) {
		return "vague";
	}

	let score = 0;
	if (QUESTION.test(text)) score += 2;
	if (TECHNOLOGY.test(text)) score += 2;
	if (CONCRETE_DETAIL.test(text)) score += 3;
	if (CODE_OR_ERROR.test(text)) score += 3;
	if (EFFORT.test(text)) score += 2;
	if (LINKS.test(text)) score += 2;
	if (body.length > 0) score += 1;
	if (genericTitle) score -= 3;

	if (score >= 4) return "specific";
	if (score <= 0) return "vague";
	return "unclear";
}

export function isVaguePost(post: PostContent): boolean {
	return classifyPost(post) === "vague";
}
