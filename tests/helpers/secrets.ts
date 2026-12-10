// Las claves se arman al correr: ningún token con formato real queda escrito
// en el repo (GitHub bloquea esos pushes y los escáneres darían falsas alarmas).
const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
export function rand(length: number, alphabet = ALNUM): string {
	let out = "";
	for (let i = 0; i < length; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
	return out;
}
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export const fakeSecrets: Record<string, () => string> = {
	"Token de bot de Discord": () => `M${rand(25)}.${rand(6)}.${rand(38)}`,
	"Webhook de Discord": () =>
		`https://discord.com/api/webhooks/${"1".repeat(1)}${rand(18, "0123456789")}/${rand(68)}`,
	"Token de GitHub": () => ["gh", "p_", rand(36)].join(""),
	"Token de GitLab": () => ["gl", "pat-", rand(20)].join(""),
	"Clave de Anthropic": () => ["sk-", "ant-", "api03-", rand(90)].join(""),
	"Clave de OpenAI": () => ["sk-", "proj-", rand(48)].join(""),
	"Clave de acceso de AWS": () => ["AK", "IA", rand(16, UPPER)].join(""),
	"Clave de API de Google": () => ["AI", "za", rand(35)].join(""),
	"Clave de Stripe": () => ["sk", "_live_", rand(30)].join(""),
	"Token de Slack": () => ["xo", "xb-", rand(12, "0123456789"), "-", rand(24)].join(""),
	"Token de npm": () => ["np", "m_", rand(36)].join(""),
	"Token de Hugging Face": () => ["h", "f_", rand(34, LETTERS)].join(""),
	"Clave de NVIDIA": () => ["nv", "api-", rand(64)].join(""),
	"Clave de SendGrid": () => ["S", "G.", rand(22), ".", rand(43)].join(""),
	"Token de bot de Telegram": () => `${rand(10, "123456789")}:AA${rand(33)}`,
};
