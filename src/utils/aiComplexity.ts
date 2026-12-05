import type { Complexity } from "@/core/types";

const STACK_TRACE =
	/(Traceback \(most recent call last\)|^\s*at .+[(:]\d+(:\d+)?\)?$|\b\w*(Error|Exception)\b:|\bline \d+\b|exit code \d+|segmentation fault|panic:)/im;

const HEAVY_REQUEST =
	/(paso a paso|a fondo|en detalle|compar(a|ar|ación|aciones)|diferencias? entre .+ y |pros y contras|ventajas y desventajas|arquitectura|diseñ(a|ar|o)|optimiz|refactoriz|escalab|rendimiento|algoritmo|complejidad|por ?qu[eé] no funciona|no (?:me )?funciona|revis(a|ar|á) (mi|este|el) código|debug|depur|implement(a|ar|o)|mejores? pr[aá]cticas|patr[oó]n(es)? de diseño)/i;

const GREETING =
	/^(hola+|holi+|buenas?|buen d[ií]a|hey|ey|gracias|muchas gracias|ty|thx|ok|okey|vale|dale|jaja+|xd+|bien|perfecto|genial)\b[\s!?.]*$/i;

const SETUP_REQUEST =
	/\b(instal|configur|despli?eg|deploy|integr|conect|migr|dockeriz|levant(o|ar) (un|el|mi))/i;
const CODE_HINT = /[{}();=<>]|=>|\b(function|const|let|def|class|import|return)\b/;
const ERROR_WORDS = /\b(error|bug|falla|crash|no funciona|excepci[oó]n)\b/i;

export function estimateComplexity(text: string): Complexity | null {
	const trimmed = text.trim();
	if (!trimmed) return null;

	const codeLines = trimmed.split("\n").filter((line) => CODE_HINT.test(line)).length;
	const questions = (trimmed.match(/\?/g) ?? []).length;

	if (
		trimmed.includes("```") ||
		codeLines >= 3 ||
		STACK_TRACE.test(trimmed) ||
		trimmed.length > 350 ||
		(questions >= 2 && trimmed.length > 120) ||
		(ERROR_WORDS.test(trimmed) && trimmed.length > 80) ||
		HEAVY_REQUEST.test(trimmed)
	) {
		return "complex";
	}

	if (
		GREETING.test(trimmed) ||
		(trimmed.length <= 45 &&
			!CODE_HINT.test(trimmed) &&
			!ERROR_WORDS.test(trimmed) &&
			!SETUP_REQUEST.test(trimmed))
	) {
		return "simple";
	}

	return null;
}

const FRESH_INFO = new RegExp(
	[
		String.raw`\b(hoy|ayer|ahora mismo|actualmente|este año|esta semana|este mes|202\d)\b`,
		String.raw`([uú]ltim[oa]s?|reciente(s|mente)?|nuev[oa]s?) (versi[oó]n|release|noticias?|actualizaci[oó]n|lanzamiento|modelo|cambios)`,
		String.raw`(noticias?|novedades|qu[eé] (le |les |te |me )?pas[oó]|se cay[oó])`,
		String.raw`\b(despidi|renunci|muri[oó]|falleci|arrest|demand[oó]|compr[oó]|adquiri|lanz[oó]|anunci[oó]|elegid|elecciones)`,
		String.raw`\b(precio|cu[aá]nto cuesta|cotizaci[oó]n|vale el (d[oó]lar|bitcoin))\b`,
		String.raw`\b(ceo|presidente|fundador) de\b`,
	].join("|"),
	"i",
);

export function needsFreshInfo(text: string): boolean {
	return FRESH_INFO.test(text);
}
