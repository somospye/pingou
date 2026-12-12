/**
 * Análisis de enlaces para el anti-estafas: extraer dominios, reconocer
 * acortadores, dominios que imitan a marcas conocidas y frases típicas de
 * estafa. Todo es puro y sin red; la lista de dominios y las redirecciones
 * viven en los servicios.
 */

import { isIP } from "node:net";

const URL_PATTERN = /https?:\/\/[^\s<>()"'`\]|]+/gi;
// Dominios escritos sin https:// ("visita discrodl.gifts"). Solo se comparan
// contra la lista de estafas, nunca contra las heurísticas.
const BARE_DOMAIN = /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}\b/gi;

export interface ExtractedLinks {
	/** URLs completas, en orden. */
	urls: string[];
	/** Dominios de las URLs y los escritos sin https://, en minúsculas y sin www. */
	hosts: string[];
}

export function normalizeHost(host: string): string {
	return host
		.toLowerCase()
		.replace(/\.$/, "")
		.replace(/^www\./, "");
}

export function extractLinks(text: string): ExtractedLinks {
	const urls = [...new Set(text.match(URL_PATTERN) ?? [])].map((url) =>
		url.replace(/[.,;:!?]+$/, ""),
	);
	const hosts = new Set<string>();
	for (const url of urls) {
		try {
			hosts.add(normalizeHost(new URL(url).hostname));
		} catch {
			// URL inválida: se ignora
		}
	}
	for (const bare of text.match(BARE_DOMAIN) ?? []) hosts.add(normalizeHost(bare));
	return { urls, hosts: [...hosts] };
}

/** El dominio y sus padres: a.b.c.com → [a.b.c.com, b.c.com, c.com]. */
export function hostAndParents(host: string): string[] {
	const parts = normalizeHost(host).split(".");
	const result: string[] = [];
	for (let i = 0; i < parts.length - 1; i++) result.push(parts.slice(i).join("."));
	return result;
}

export const SHORTENERS: ReadonlySet<string> = new Set([
	"bit.ly",
	"bitly.com",
	"tinyurl.com",
	"t.co",
	"cutt.ly",
	"is.gd",
	"v.gd",
	"rb.gy",
	"shorturl.at",
	"tiny.cc",
	"ow.ly",
	"rebrand.ly",
	"s.id",
	"t.ly",
	"bl.ink",
	"buff.ly",
	"lnkd.in",
	"qrco.de",
	"shorturl.asia",
	"goo.su",
	"clck.ru",
	"dsc.gg",
	"u.to",
	"surl.li",
]);

export function isShortener(host: string): boolean {
	return SHORTENERS.has(normalizeHost(host));
}

/** Dominios oficiales de las marcas que más se imitan. */
const BRANDS: ReadonlyArray<{ name: string; tokens: string[]; official: string[] }> = [
	{
		name: "Discord",
		tokens: ["discord", "discordapp", "discordnitro"],
		official: [
			"discord.com",
			"discord.gg",
			"discordapp.com",
			"discordapp.net",
			"discord.media",
			"discord.new",
			"discord.gift",
			"discord.dev",
			"discord.co",
			"discordstatus.com",
			"dis.gd",
			// Documentación de librerías, muy compartida en un servidor de programación
			"discord.js.org",
			"discordjs.guide",
			"discordjs.dev",
			"discord-api-types.dev",
			"discordpy.readthedocs.io",
		],
	},
	{
		name: "Steam",
		tokens: ["steamcommunity", "steampowered"],
		official: ["steamcommunity.com", "steampowered.com", "steamstatic.com", "steam-chat.com"],
	},
	{
		name: "GitHub",
		tokens: ["github"],
		official: [
			"github.com",
			"github.io",
			"githubusercontent.com",
			"githubassets.com",
			"github.dev",
			"github.blog",
			"githubstatus.com",
			"githubnext.com",
		],
	},
];

const HOMOGLYPHS: Record<string, string> = {
	"0": "o",
	"1": "l",
	"3": "e",
	"4": "a",
	"5": "s",
	"7": "t",
	"@": "a",
	"!": "i",
	"|": "l",
};

/** Lleva un dominio a letras simples: d1sc0rd-n1tro → discordnitro. */
function canonical(text: string): string {
	return text
		.toLowerCase()
		.split("")
		.map((char) => HOMOGLYPHS[char] ?? char)
		.join("")
		.replace(/rn/g, "m")
		.replace(/vv/g, "w")
		.replace(/[^a-z]/g, "");
}

/** Distancia de edición con transposiciones (Damerau-Levenshtein simple). */
export function editDistance(a: string, b: string): number {
	const rows = a.length + 1;
	const cols = b.length + 1;
	const d: number[][] = Array.from({ length: rows }, (_, i) =>
		Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
	);
	for (let i = 1; i < rows; i++) {
		for (let j = 1; j < cols; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			const row = d[i] as number[];
			const prev = d[i - 1] as number[];
			row[j] = Math.min(
				(prev[j] as number) + 1,
				(row[j - 1] as number) + 1,
				(prev[j - 1] as number) + cost,
			);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
				row[j] = Math.min(row[j] as number, ((d[i - 2] as number[])[j - 2] as number) + 1);
			}
		}
	}
	return (d[a.length] as number[])[b.length] as number;
}

const isOfficial = (host: string, official: readonly string[]) =>
	official.some((domain) => host === domain || host.endsWith(`.${domain}`));

/** Palabras que acompañan a una marca en dominios de estafa: discord-nitro-gift. */
const BAIT_WORDS = [
	"gift",
	"nitro",
	"free",
	"gratis",
	"promo",
	"claim",
	"login",
	"verify",
	"verification",
	"auth",
	"account",
	"security",
	"support",
	"airdrop",
	"drop",
	"event",
	"reward",
	"bonus",
	"trade",
	"skin",
	"giveaway",
	"help",
	"appeal",
];

/**
 * Si el dominio imita a una marca conocida sin ser oficial, devuelve el
 * nombre de la marca. Cuenta como imitación:
 * - una palabra casi igual a la marca: disc0rd, discrod, steamcommunlty, gihtub;
 * - la marca junto a una palabra de carnada: discord-nitro-gift, steam-login;
 * - un dominio con punycode (xn--), que mezcla letras de otros alfabetos.
 * "discordjs.guide" o "github-stats.dev" no cuentan: nombrar la marca no basta.
 */
export function lookalikeBrand(rawHost: string): string | null {
	const host = normalizeHost(rawHost);
	if (BRANDS.some((brand) => isOfficial(host, brand.official))) return null;
	if (host.split(".").some((label) => label.startsWith("xn--"))) return "un dominio conocido";

	const labels = host.split(".").slice(0, -1);
	const flat = canonical(labels.join(""));
	const hasBait = BAIT_WORDS.some((word) => flat.includes(word));
	for (const brand of BRANDS) {
		for (const token of brand.tokens) {
			if (flat.includes(token)) {
				if (hasBait) return brand.name;
				continue;
			}
			for (const label of labels) {
				const word = canonical(label);
				if (word.length < 5 || word === token) continue;
				if (Math.abs(word.length - token.length) <= 2 && editDistance(word, token) <= 2) {
					return brand.name;
				}
			}
		}
		// La marca sola como nombre del dominio, sin ser oficial: discord.xyz
		if (labels.some((label) => brand.tokens.includes(canonical(label)))) return brand.name;
	}
	return null;
}

/** Frases típicas de estafa en Discord (en español e inglés). */
const SCAM_PHRASES: ReadonlyArray<{ reason: string; pattern: RegExp }> = [
	{
		reason: "ofrece Nitro gratis",
		pattern:
			/nitro.{0,40}(gratis|free|regal|gift|claim|reclam)|(gratis|free|regal|gift).{0,40}nitro/i,
	},
	{
		reason: "ofrece un regalo de Steam",
		pattern: /(steam|cs2|csgo).{0,40}(gift|regalo|skins? gratis|\$\s?\d+|\d+\s?\$|usd)/i,
	},
	{
		reason: "dice que reportó tu cuenta por error",
		pattern:
			/(accidentally|by mistake|por error|sin querer).{0,40}report|report.{0,40}(por error|sin querer|by mistake|accidentally)/i,
	},
	{
		reason: "pide probar un juego o una app",
		pattern: /(prueba|probar|testea|try|test).{0,20}(mi|my|nuestro|our).{0,10}(juego|game|app)/i,
	},
	{
		reason: "habla de un airdrop o sorteo de cripto",
		pattern: /(airdrop|giveaway|sorteo).{0,60}(claim|reclam|wallet|billetera|cripto|crypto|token)/i,
	},
	{
		reason: "pide clonar un repositorio para un trabajo",
		pattern:
			/(clona|clone|descarga|download|ejecuta|corre|run).{0,40}(repo|repositorio|npm install|\.zip).{0,120}(trabajo|job|entrevista|interview|prueba t[eé]cnica|test task|paid|pago)|(trabajo|job|entrevista|interview|prueba t[eé]cnica|test task).{0,120}(clona|clone|descarga|download|ejecuta|run).{0,40}(repo|repositorio|npm install|\.zip)/i,
	},
];

/** Motivos de sospecha que aparecen en el texto. */
export function scamPhrases(text: string): string[] {
	return SCAM_PHRASES.filter((phrase) => phrase.pattern.test(text)).map((phrase) => phrase.reason);
}

const PRIVATE_V4 =
	/^(?:0\.|10\.|127\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;

/**
 * Un link http(s) público: sin credenciales ni hosts internos. Se usa antes
 * de seguir redirecciones o leer una página que pasó alguien.
 */
export function isSafePublicUrl(raw: string): boolean {
	try {
		const url = new URL(raw);
		if (url.protocol !== "http:" && url.protocol !== "https:") return false;
		if (url.username || url.password) return false;
		const hostname = url.hostname.toLowerCase();
		if (
			hostname === "localhost" ||
			hostname.endsWith(".localhost") ||
			hostname.endsWith(".local") ||
			hostname.endsWith(".internal")
		) {
			return false;
		}
		const bare = hostname.replace(/^\[|\]$/g, "");
		const version = isIP(bare);
		if (version === 4) return !PRIVATE_V4.test(bare);
		if (version === 6) return bare !== "::1" && !/^(?:fc|fd|fe80|ff|::ffff)/i.test(bare);
		return true;
	} catch {
		return false;
	}
}
