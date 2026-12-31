/**
 * Indica si una pregunta parece vaga (muy corta, repetitiva o sin contexto),
 * con reglas simples y sin IA. Se usa con los títulos de los posts de foro.
 */
export function isVagueQuestion(text: string): boolean {
	const t = text.toLowerCase().trim();
	const words = t.split(/\s+/);
	const uniqueWords = new Set(words).size;

	let score = Math.min(t.length / 20, 3) + Math.min(words.length / 5, 3);

	// señales de calidad
	if (t.includes("?")) score += 1;
	if (/[{}();=<>]/.test(t)) score += 2;
	if (/(error|bug|fail|no funciona|crash)/.test(t)) score += 2;
	if (/(porque|cuando|intento|deberia|esperaba)/.test(t)) score += 2;

	// penalizaciones: repite mucho o tiene muy pocas palabras
	if (uniqueWords / words.length < 0.5) score -= 2;
	if (words.length / uniqueWords > 2) score -= 2;
	if (words.length < 4) score -= 3;

	return score < 3;
}
