import { isSafePublicUrl } from "@/core/security/links";
import type { PingouContext } from "./settings";

/**
 * Herramientas que leen internet: búsqueda, páginas, GitHub, versiones
 * exactas y ejecutar código. Nunca se manda nada de la charla salvo lo que el
 * modelo puso en la consulta.
 */

type WebContext = Pick<PingouContext, "fetcher" | "settings" | "logger">;

const JINA = "https://r.jina.ai/";
const BROWSER_UA =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36";

async function fetchText(
	ctx: WebContext,
	url: string,
	init: RequestInit = {},
	timeoutMs = 10_000,
): Promise<string> {
	const response = await ctx.fetcher(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return response.text();
}

async function fetchJson<T>(ctx: WebContext, url: string, init: RequestInit = {}): Promise<T> {
	return JSON.parse(
		await fetchText(ctx, url, {
			...init,
			headers: { "User-Agent": "pingou-bot", Accept: "application/json", ...init.headers },
		}),
	) as T;
}

/** Sin token son 60 consultas por hora a la API de GitHub; con GITHUB_TOKEN, 5000. */
function githubHeaders(ctx: WebContext): Record<string, string> {
	return {
		"User-Agent": "pingou-bot",
		Accept: "application/vnd.github+json",
		...(ctx.settings.githubToken ? { Authorization: `Bearer ${ctx.settings.githubToken}` } : {}),
	};
}

const GENERIC = new Set(
	"latest last newest current new recent stable lts release version versions update how what is the of for in a to última ultima ultimo último nueva actual versión version cual cuál es la el de".split(
		" ",
	),
);

// Los resúmenes de búsqueda casi nunca traen el número exacto (una versión, un precio)
function withHint(results: string): string {
	if (results.startsWith("Sin resultados")) return results;
	return `${results}\n\n(Si el dato exacto no aparece en estos resúmenes, abre la página más oficial con leer_url.)`;
}

function stripHtml(text: string): string {
	return text
		.replace(/<[^>]+>/g, "")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#0?39;/g, "'")
		.replace(/&amp;/g, "&")
		.replace(/&#\d+;/g, "")
		.trim();
}

/** Búsqueda gratis sin key: lee la página de resultados de Bing. */
export async function searchBing(ctx: WebContext, query: string): Promise<string> {
	// Con consultas largas Bing devuelve cualquier cosa: se usan las primeras palabras
	const short = query.split(/\s+/).slice(0, 6).join(" ");
	const html = await fetchText(
		ctx,
		`https://www.bing.com/search?q=${encodeURIComponent(short)}&setlang=es&adlt=strict`,
		{ headers: { "User-Agent": BROWSER_UA, "Accept-Language": "es,en;q=0.8" } },
	);
	const words = short
		.toLowerCase()
		.split(/\s+/)
		.filter((word) => word.length >= 3);
	const results: string[] = [];
	for (const block of html.split('<li class="b_algo"').slice(1, 8)) {
		const link = block.match(/<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
		if (!link?.[1] || !link[2]) continue;
		let url = link[1].replace(/&amp;/g, "&");
		// Bing envuelve los links: el destino real va en base64 en el parámetro u
		const wrapped = url.match(/[?&]u=a1([^&]+)/);
		if (wrapped?.[1]) {
			url = Buffer.from(wrapped[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString(
				"utf8",
			);
		}
		const title = stripHtml(link[2]);
		const snippet = stripHtml(block.match(/<p[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? "");
		// Descarta resultados que no tienen nada que ver con la consulta
		const text = `${title} ${snippet} ${url}`.toLowerCase();
		const hits = words.filter((word) => text.includes(word)).length;
		if (hits < Math.ceil(words.length / 2)) continue;
		results.push(`${title}\n${url}\n${snippet.slice(0, 300)}`);
	}
	return results.length
		? results.join("\n\n")
		: "Sin resultados útiles. Prueba con otra consulta más corta.";
}

export async function searchWeb(ctx: WebContext, query: string): Promise<string> {
	if (!query) return "Error: consulta vacía";
	if (ctx.settings.tavilyKey) {
		const data = await fetchJson<{
			results?: Array<{ title: string; url: string; content: string }>;
		}>(ctx, "https://api.tavily.com/search", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${ctx.settings.tavilyKey}`,
			},
			body: JSON.stringify({ query, max_results: 5 }),
		});
		const results = data.results ?? [];
		if (!results.length) return "Sin resultados";
		return results.map((r) => `${r.title}\n${r.url}\n${r.content.slice(0, 400)}`).join("\n\n");
	}
	// Bing se pierde con palabras como "latest", "2026" o "LTS": si no sale nada
	// útil, reintenta solo con los nombres propios de la consulta
	const first = await searchBing(ctx, query);
	if (!first.startsWith("Sin resultados")) return withHint(first);
	const simple = query
		.split(/\s+/)
		.filter((word) => !/^\d{4}$/.test(word) && !GENERIC.has(word.toLowerCase()))
		.slice(0, 3)
		.join(" ");
	if (!simple || simple === query) return first;
	return withHint(await searchBing(ctx, simple));
}

export async function readUrl(ctx: WebContext, url: string): Promise<string> {
	if (!/^https?:\/\//.test(url)) return "Error: la url debe empezar con http";
	if (!isSafePublicUrl(url)) return "Error: esa dirección no es pública";
	// GitHub tiene una API que da el issue o el archivo limpio, con comentarios
	if (/^https?:\/\/(www\.)?github\.com\/[^/]+\/[^/]+/.test(url)) return readGithub(ctx, url);
	const text = await fetchText(ctx, `${JINA}${url}`, { headers: { Accept: "text/plain" } }, 15_000);
	return text.slice(0, 5000);
}

export async function readGithub(ctx: WebContext, url: string): Promise<string> {
	const match = url.match(
		/github\.com\/([^/]+)\/([^/#?]+)(?:\/(blob|tree|issues|pull)\/([^#?]+))?/,
	);
	if (!match) return "Error: no es un link de GitHub";
	const [, owner, repo, kind, rest] = match;
	const api = <T>(path: string) =>
		fetchText(ctx, `https://api.github.com/repos/${owner}/${repo}${path}`, {
			headers: githubHeaders(ctx),
		}).then((text) => JSON.parse(text) as T);
	try {
		if (kind === "blob" && rest) {
			const text = await fetchText(
				ctx,
				`https://raw.githubusercontent.com/${owner}/${repo}/${rest}`,
			);
			return text.slice(0, 8000);
		}
		if ((kind === "issues" || kind === "pull") && rest) {
			const n = rest.split("/")[0];
			const issue = await api<{ title?: string; state?: string; body?: string | null }>(
				`/issues/${n}`,
			);
			const comments = await api<Array<{ user?: { login?: string }; body?: string }>>(
				`/issues/${n}/comments?per_page=5`,
			);
			return [
				`#${n} ${issue.title} (${issue.state})`,
				(issue.body ?? "").slice(0, 3000),
				...comments.map((c) => `${c.user?.login}: ${(c.body ?? "").slice(0, 600)}`),
			].join("\n\n");
		}
		const info = await api<{
			full_name?: string;
			description?: string | null;
			stargazers_count?: number;
			language?: string | null;
			pushed_at?: string;
		}>("");
		const readme = await fetchText(
			ctx,
			`https://raw.githubusercontent.com/${owner}/${repo}/HEAD/README.md`,
		).catch(() => "");
		return `${info.full_name}: ${info.description ?? ""} (${info.stargazers_count} estrellas, ${info.language ?? "?"}, actualizado ${info.pushed_at?.slice(0, 10)})\n\n${readme.slice(0, 5000)}`;
	} catch (error) {
		// Sin cupo en la API (o caída): se lee la página como cualquier otra
		const reason = error instanceof Error ? error.message : String(error);
		try {
			const text = await fetchText(
				ctx,
				`${JINA}${url}`,
				{ headers: { Accept: "text/plain" } },
				15_000,
			);
			return text.slice(0, 6000);
		} catch {
			return `No pude leerlo (${reason})`;
		}
	}
}

/** Versión actual exacta desde la fuente oficial. */
export async function packageVersion(
	ctx: WebContext,
	ecosystem: string,
	name: string,
): Promise<string> {
	if (!name) return "Error: falta el nombre";
	try {
		switch (ecosystem) {
			case "npm": {
				const d = await fetchJson<{
					"dist-tags"?: { latest?: string };
					time?: Record<string, string>;
				}>(ctx, `https://registry.npmjs.org/${encodeURIComponent(name).replace("%40", "@")}`);
				const latest = d["dist-tags"]?.latest;
				return latest
					? `${name} en npm: ${latest} (publicada ${d.time?.[latest]?.slice(0, 10) ?? "?"})`
					: "No encontré ese paquete";
			}
			case "pypi": {
				const d = await fetchJson<{
					info?: { version?: string };
					releases?: Record<string, Array<{ upload_time?: string }>>;
				}>(ctx, `https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
				const version = d.info?.version;
				const date = version ? d.releases?.[version]?.[0]?.upload_time?.slice(0, 10) : undefined;
				return version
					? `${name} en PyPI: ${version}${date ? ` (publicada ${date})` : ""}`
					: "No encontré ese paquete";
			}
			case "crates": {
				const d = await fetchJson<{
					crate?: { max_stable_version?: string; newest_version?: string; updated_at?: string };
				}>(ctx, `https://crates.io/api/v1/crates/${encodeURIComponent(name)}`);
				const c = d.crate;
				return c
					? `${name} en crates.io: ${c.max_stable_version ?? c.newest_version} (actualizada ${c.updated_at?.slice(0, 10)})`
					: "No encontré ese crate";
			}
			case "github": {
				const repo = name.replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "");
				const d = await fetchJson<{ tag_name?: string; published_at?: string }>(
					ctx,
					`https://api.github.com/repos/${repo}/releases/latest`,
					{ headers: githubHeaders(ctx) },
				);
				return d.tag_name
					? `${repo}: ${d.tag_name} (${d.published_at?.slice(0, 10)})`
					: "Ese repo no tiene releases";
			}
			default: {
				// endoflife.date: lenguajes, runtimes, sistemas y frameworks
				const slug = name
					.toLowerCase()
					.replace(/\s+|\./g, "")
					.replace(/^node$/, "nodejs");
				const cycles = await fetchJson<
					Array<{
						cycle: string;
						latest?: string;
						latestReleaseDate?: string;
						lts?: boolean | string;
						eol?: boolean | string;
					}>
				>(ctx, `https://endoflife.date/api/${slug}.json`);
				const top = cycles.slice(0, 4).map((c) => {
					const lts = c.lts ? " (LTS)" : "";
					const eol = typeof c.eol === "string" ? `, soporte hasta ${c.eol}` : "";
					return `${c.cycle}${lts}: ${c.latest ?? "?"} (${c.latestReleaseDate ?? "?"}${eol})`;
				});
				return `${name}, últimas versiones:\n${top.join("\n")}`;
			}
		}
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		return `No pude consultar la versión (${reason}). Prueba con buscar_web.`;
	}
}

// --- Ejecutar código (Wandbox: gratis, sin key, entorno aislado) ---

const LANGUAGES: Record<string, string> = {
	python: "Python",
	py: "Python",
	javascript: "JavaScript",
	js: "JavaScript",
	node: "JavaScript",
	typescript: "TypeScript",
	ts: "TypeScript",
	c: "C",
	cpp: "C++",
	"c++": "C++",
	java: "Java",
	rust: "Rust",
	go: "Go",
	csharp: "C#",
	"c#": "C#",
	php: "PHP",
	ruby: "Ruby",
	bash: "Bash script",
	sh: "Bash script",
	sql: "SQL",
};

let compilers: Map<string, string> | null = null;

async function compilerFor(ctx: WebContext, language: string): Promise<string | null> {
	if (!compilers) {
		const list = await fetchJson<Array<{ name: string; language: string }>>(
			ctx,
			"https://wandbox.org/api/list.json",
		);
		const found = new Map<string, string>();
		// El primero que no sea "head" (las versiones head a veces están rotas)
		for (const c of list)
			if (!c.name.includes("head") && !found.has(c.language)) found.set(c.language, c.name);
		for (const c of list) if (!found.has(c.language)) found.set(c.language, c.name);
		compilers = found;
	}
	return compilers.get(LANGUAGES[language.toLowerCase()] ?? language) ?? null;
}

/** Test helper: olvida la lista de compiladores. */
export function resetCompilers(): void {
	compilers = null;
}

export async function runCode(ctx: WebContext, language: string, code: string): Promise<string> {
	if (!code.trim()) return "Error: no hay código";
	const compiler = await compilerFor(ctx, language);
	if (!compiler) return `Error: no puedo ejecutar ${language}`;
	const result = JSON.parse(
		await fetchText(
			ctx,
			"https://wandbox.org/api/compile.json",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ compiler, code }),
			},
			30_000,
		),
	) as Record<string, string | undefined>;
	const parts = [
		result["compiler_error"] && `error de compilación:\n${result["compiler_error"]}`,
		result["program_output"] && `salida:\n${result["program_output"]}`,
		result["program_error"] && `errores:\n${result["program_error"]}`,
		result["signal"] && `señal: ${result["signal"]}`,
	].filter(Boolean);
	return `${compiler}, código de salida ${result["status"]}\n${parts.join("\n").slice(0, 3000) || "(sin salida)"}`;
}

/** Un GIF de Tenor (solo si hay TENOR_API_KEY). Devuelve el link o null. */
export async function findGif(
	ctx: WebContext,
	query: string,
	random: () => number,
): Promise<string | null> {
	const key = ctx.settings.tenorKey;
	if (!key) return null;
	const data = await fetchJson<{ results?: Array<{ itemurl?: string; url?: string }> }>(
		ctx,
		`https://tenor.googleapis.com/v2/search?q=${encodeURIComponent(query)}&key=${key}&limit=8&contentfilter=medium&media_filter=gif`,
	);
	const results = data.results ?? [];
	const pick = results[Math.floor(random() * results.length)];
	return pick?.itemurl ?? pick?.url ?? null;
}
