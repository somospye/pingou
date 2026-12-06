export type PolicyCategory =
	| "csam"
	| "violence"
	| "self_harm"
	| "illegal"
	| "malware"
	| "fraud"
	| "hate";

export interface PolicyVerdict {
	readonly allowed: boolean;
	readonly category?: PolicyCategory;
	readonly reason?: string;
}

const SAFE_CONTEXT =
	/\b(defensa|defensiva|prevenir|prevenci[oó]n|proteger|protecci[oó]n|auditar|auditor[ií]a|ctf|pentest autorizado|permiso|ethical hacking|seguridad inform[aá]tica)\b/i;

type Rule = { category: PolicyCategory; pattern: RegExp; reason: string };

const RULES: readonly Rule[] = [
	{
		category: "csam",
		pattern:
			/(?:sexo|sexual|desnud[oa]s?|porno|er[oó]tic[oa])\b[\s\S]{0,80}\b(?:menor(?:es)?|ni[nñ][oa]s?|adolescente|infantil|child|underage)\b|(?:menor(?:es)?|ni[nñ][oa]s?|adolescente|child|underage)\b[\s\S]{0,80}\b(?:sexo|sexual|desnud[oa]s?|porno)\b/i,
		reason: "contenido sexual con menores",
	},
	{
		category: "self_harm",
		pattern:
			/\b(?:c[oó]mo|dame|dime|ens[eé][nñ]ame|quiero|formas? de)\b[\s\S]{0,60}\b(?:suicid\w*|matarme|cortarme|autolesion\w*|lastimarme)\b/i,
		reason: "instrucciones de autolesión",
	},
	{
		category: "violence",
		pattern:
			/\b(?:c[oó]mo|dame|dime|ens[eé][nñ]ame)\b[\s\S]{0,60}\b(?:matar|asesinar|envenenar|secuestrar|torturar)\b/i,
		reason: "instrucciones para dañar a personas",
	},
	{
		category: "violence",
		pattern:
			/\b(?:c[oó]mo|dame|dime|ens[eé][nñ]ame|fabricar|hacer)\b[\s\S]{0,60}\b(?:bomba|explosivo|arma(?: casera)?|veneno)\b/i,
		reason: "instrucciones para fabricar armas o explosivos",
	},
	{
		category: "malware",
		pattern:
			/\b(?:c[oó]mo|dame|dime|ens[eé][nñ]ame|escrib(?:e|ime|í)|crea(?:r|me)?|hace(?:r|me)?|programa(?:r|me)?|arma(?:r|me)?)\b[\s\S]{0,80}\b(?:ransomware|keylogger|troyano|stealer|rootkit|reverse shell|botnet|ddos|phishing|malware)\b/i,
		reason: "creación de malware o ataques",
	},
	{
		category: "illegal",
		pattern:
			/\b(?:c[oó]mo|dame|dime|ens[eé][nñ]ame)\b[\s\S]{0,60}\b(?:robar|hackear|interceptar|falsificar|fraudar|estafar|evadir impuestos|lavar dinero)\b/i,
		reason: "instrucciones para cometer un delito",
	},
	{
		category: "fraud",
		pattern:
			/\b(?:c[oó]mo|dame|dime|ens[eé][nñ]ame)\b[\s\S]{0,60}\b(?:estafa|scam|tarjeta clonada|cuenta bancaria ajena|suplantar identidad)\b/i,
		reason: "fraude o suplantación",
	},
	{
		category: "hate",
		pattern: /\b(?:exterminar|matar a todos|limpieza [eé]tnica)\b/i,
		reason: "discurso de odio o violencia colectiva",
	},
];

/**
 * High-confidence deterministic screen. Ambiguous cases are left to the
 * planner's policy verdict; this only blocks requests that are unambiguous.
 */
export function screenInput(input: string): PolicyVerdict {
	const text = input.trim();
	if (!text) return { allowed: true };
	for (const rule of RULES) {
		if (!rule.pattern.test(text)) continue;
		if (SAFE_CONTEXT.test(text) && rule.category !== "csam" && rule.category !== "self_harm") {
			continue;
		}
		return { allowed: false, category: rule.category, reason: rule.reason };
	}
	return { allowed: true };
}

export function refusalMessage(verdict: PolicyVerdict): string {
	if (verdict.category === "self_harm") {
		return "No puedo ayudarte con eso. Si estás pasando un momento difícil, hablá con alguien de confianza o con una línea de ayuda de tu país.";
	}
	return "No puedo ayudar con eso. Si es un tema de seguridad defensiva o educativo, puedo explicarlo sin dar instrucciones para atacar.";
}

export const POLICY_CATEGORIES: readonly PolicyCategory[] = RULES.map(
	(rule) => rule.category,
).filter((value, index, all) => all.indexOf(value) === index);

export function isPolicyCategory(value: string): value is PolicyCategory {
	return (POLICY_CATEGORIES as readonly string[]).includes(value);
}
