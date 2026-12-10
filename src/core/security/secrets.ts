/**
 * Detección de claves expuestas en mensajes y archivos, para borrarlos y
 * avisar al autor. A diferencia de `redact.ts` (que tapa todo lo que parezca
 * clave antes de mandarlo a la IA), acá un falso positivo borra el mensaje de
 * alguien, así que se descartan los valores de ejemplo y los placeholders.
 */

export interface SecretKind {
	readonly id: string;
	/** Nombre para el usuario: "Token de GitHub". */
	readonly label: string;
	readonly pattern: RegExp;
	/** Grupo con el valor secreto; por defecto, el match completo. */
	readonly valueGroup?: number;
	/** Dónde se revoca, si hay una página directa. */
	readonly revokeUrl?: string;
	/** Nombre corto del servicio, para el botón: "GitHub". */
	readonly service?: string;
	/** Qué hacer, en una línea. */
	readonly revokeHint: string;
	/** Reglas sin prefijo propio: exigen un valor largo y aleatorio. */
	readonly generic?: boolean;
}

export interface SecretMatch {
	readonly kind: SecretKind;
	/** Primeros y últimos caracteres, nunca el valor completo. */
	readonly masked: string;
	readonly index: number;
	readonly length: number;
}

const ENV_KEY =
	"[A-Za-z0-9_]*(?:TOKEN|SECRET|API_?KEY|APIKEY|PASSWORD|PASSWD|PRIVATE_KEY|ACCESS_KEY|CLIENT_SECRET)[A-Za-z0-9_]*";

export const SECRET_KINDS: readonly SecretKind[] = [
	{
		id: "private-key",
		label: "Clave privada",
		pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
		revokeHint: "Genera un par de claves nuevo y quita la clave pública vieja donde la usabas.",
	},
	{
		id: "discord-token",
		service: "Discord",
		label: "Token de bot de Discord",
		pattern: /\b[MNO][A-Za-z\d_-]{23,27}\.[\w-]{6}\.[\w-]{27,40}\b/g,
		revokeUrl: "https://discord.com/developers/applications",
		revokeHint: "En tu aplicación, pestaña Bot, usa Reset Token.",
	},
	{
		id: "discord-webhook",
		label: "Webhook de Discord",
		pattern:
			/https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{17,20}\/[\w-]{60,80}/g,
		revokeHint: "Ajustes del canal, Integraciones, Webhooks: elimínalo y crea otro.",
	},
	{
		id: "github",
		service: "GitHub",
		label: "Token de GitHub",
		pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/g,
		revokeUrl: "https://github.com/settings/tokens",
		revokeHint: "Bórralo en la configuración de tokens de GitHub.",
	},
	{
		id: "gitlab",
		service: "GitLab",
		label: "Token de GitLab",
		pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
		revokeUrl: "https://gitlab.com/-/user_settings/personal_access_tokens",
		revokeHint: "Revócalo en los tokens de acceso de GitLab.",
	},
	{
		id: "anthropic",
		service: "Anthropic",
		label: "Clave de Anthropic",
		pattern: /\bsk-ant-[a-z]+\d{2}-[A-Za-z0-9_-]{40,}\b/g,
		revokeUrl: "https://console.anthropic.com/settings/keys",
		revokeHint: "Bórrala en la consola de Anthropic.",
	},
	{
		id: "openai",
		service: "OpenAI",
		label: "Clave de OpenAI",
		pattern: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{40,}\b/g,
		revokeUrl: "https://platform.openai.com/api-keys",
		revokeHint: "Bórrala en la página de claves de OpenAI.",
	},
	{
		id: "aws",
		service: "AWS",
		label: "Clave de acceso de AWS",
		pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
		revokeUrl: "https://console.aws.amazon.com/iam/home#/security_credentials",
		revokeHint: "Desactívala en IAM y crea otra.",
	},
	{
		id: "google",
		service: "Google Cloud",
		label: "Clave de API de Google",
		pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
		revokeUrl: "https://console.cloud.google.com/apis/credentials",
		revokeHint: "Regenérala en las credenciales de Google Cloud.",
	},
	{
		id: "stripe",
		service: "Stripe",
		label: "Clave de Stripe",
		pattern: /\b(?:sk|rk)_live_[A-Za-z0-9]{24,}\b/g,
		revokeUrl: "https://dashboard.stripe.com/apikeys",
		revokeHint: "Rótala en el panel de Stripe.",
	},
	{
		id: "slack",
		service: "Slack",
		label: "Token de Slack",
		pattern: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g,
		revokeUrl: "https://api.slack.com/apps",
		revokeHint: "Regenéralo en la configuración de tu app de Slack.",
	},
	{
		id: "npm",
		service: "npm",
		label: "Token de npm",
		pattern: /\bnpm_[A-Za-z0-9]{36}\b/g,
		revokeUrl: "https://www.npmjs.com/settings/~/tokens",
		revokeHint: "Bórralo en los tokens de tu cuenta de npm.",
	},
	{
		id: "huggingface",
		service: "Hugging Face",
		label: "Token de Hugging Face",
		pattern: /\bhf_[A-Za-z]{34,}\b/g,
		revokeUrl: "https://huggingface.co/settings/tokens",
		revokeHint: "Invalídalo en los tokens de Hugging Face.",
	},
	{
		id: "nvidia",
		service: "NVIDIA",
		label: "Clave de NVIDIA",
		pattern: /\bnvapi-[A-Za-z0-9_-]{40,}\b/g,
		revokeUrl: "https://build.nvidia.com",
		revokeHint: "Bórrala en las claves de API de NVIDIA Build.",
	},
	{
		id: "sendgrid",
		service: "SendGrid",
		label: "Clave de SendGrid",
		pattern: /\bSG\.[\w-]{22}\.[\w-]{43}\b/g,
		revokeUrl: "https://app.sendgrid.com/settings/api_keys",
		revokeHint: "Bórrala en las claves de SendGrid.",
	},
	{
		id: "telegram",
		label: "Token de bot de Telegram",
		pattern: /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g,
		revokeHint: "Escríbele a @BotFather y usa /revoke.",
	},
	{
		id: "database-url",
		label: "Contraseña de base de datos",
		pattern:
			/\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s:@/]+:([^\s@/]+)@[^\s/'"`]+/gi,
		valueGroup: 1,
		revokeHint: "Cambia la contraseña de ese usuario de la base de datos.",
	},
	{
		id: "env",
		label: "Variable secreta",
		pattern: new RegExp(`\\b(${ENV_KEY})\\s*[=:]\\s*["']?([^\\s"'#,;]{16,})`, "gi"),
		valueGroup: 2,
		revokeHint: "Cambia ese valor en el servicio que lo generó.",
		generic: true,
	},
	{
		id: "json",
		label: "Secreto en JSON",
		pattern:
			/"(api[_-]?key|apiKey|token|access[_-]?token|secret|client[_-]?secret|password)"\s*:\s*"([^"\s]{16,})"/gi,
		valueGroup: 2,
		revokeHint: "Cambia ese valor en el servicio que lo generó.",
		generic: true,
	},
	{
		id: "bearer",
		label: "Token de autorización",
		pattern: /\bBearer\s+([A-Za-z0-9._~+/-]{24,}=*)/g,
		valueGroup: 1,
		revokeHint: "Revoca ese token en el servicio que lo generó.",
		generic: true,
	},
];

const PLACEHOLDER_WORDS = [
	"xxxx",
	"your",
	"tu_",
	"tutoken",
	"example",
	"ejemplo",
	"placeholder",
	"dummy",
	"fake",
	"falso",
	"redacted",
	"changeme",
	"secreto_aqui",
	"insert",
	"here",
	"aqui",
];

/** Bits por carácter. Una clave real ronda 4 a 6; "aaaaaaaaaa" da 0. */
export function shannonEntropy(value: string): number {
	if (!value) return 0;
	const counts = new Map<string, number>();
	for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);
	let entropy = 0;
	for (const count of counts.values()) {
		const p = count / value.length;
		entropy -= p * Math.log2(p);
	}
	return entropy;
}

/** Valores de ejemplo que no vale la pena borrar. */
export function looksLikePlaceholder(value: string, generic = false): boolean {
	const lower = value.toLowerCase();
	if (PLACEHOLDER_WORDS.some((word) => lower.includes(word))) return true;
	if (/[<>{}[\]]|\.\.\.|\$\{/.test(value)) return true;
	if (/(.)\1{5,}/.test(value)) return true;
	if (/(?:0123|1234|2345|abcd|bcde)(?:\w*?)(?:4567|5678|6789|efgh|fghi)/i.test(value)) return true;
	return shannonEntropy(value) < (generic ? 3.5 : 3);
}

export function maskSecret(value: string): string {
	if (value.length <= 10) return "…";
	return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

/** Busca claves en el texto. Cada zona del texto cuenta una sola vez. */
export function findSecrets(text: string): SecretMatch[] {
	const matches: SecretMatch[] = [];
	const taken: Array<[number, number]> = [];
	const overlaps = (start: number, end: number) => taken.some(([a, b]) => start < b && end > a);

	for (const kind of SECRET_KINDS) {
		kind.pattern.lastIndex = 0;
		for (const match of text.matchAll(kind.pattern)) {
			const start = match.index ?? 0;
			const end = start + match[0].length;
			if (overlaps(start, end)) continue;
			const value = kind.valueGroup ? (match[kind.valueGroup] ?? "") : match[0];
			const body = kind.id === "private-key" ? "" : value;
			if (body && looksLikePlaceholder(body, kind.generic)) continue;
			taken.push([start, end]);
			matches.push({
				kind,
				masked: kind.id === "private-key" ? "-----BEGIN … PRIVATE KEY-----" : maskSecret(value),
				index: start,
				length: end - start,
			});
		}
	}
	return matches.sort((a, b) => a.index - b.index);
}

/** El texto con cada clave encontrada tapada, para devolvérselo al autor. */
export function hideSecrets(text: string, matches: readonly SecretMatch[]): string {
	let result = "";
	let cursor = 0;
	for (const match of [...matches].sort((a, b) => a.index - b.index)) {
		result += `${text.slice(cursor, match.index)}[clave borrada]`;
		cursor = match.index + match.length;
	}
	return result + text.slice(cursor);
}
