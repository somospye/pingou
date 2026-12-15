import { beforeEach, describe, expect, test } from "bun:test";
import { silentLogger } from "@/core/logger";
import type { PingouSettings } from "@/services/pingou/settings";
import {
	findGif,
	packageVersion,
	readGithub,
	readUrl,
	resetCompilers,
	runCode,
	searchBing,
	searchWeb,
} from "@/services/pingou/web";

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;

function web(routes: Array<[RegExp, Route]>, settings: Partial<PingouSettings> = {}) {
	const urls: string[] = [];
	const fetcher = (async (input: string, init?: RequestInit) => {
		urls.push(input);
		const route = routes.find(([pattern]) => pattern.test(input));
		if (!route) return new Response("no", { status: 404 });
		return route[1](input, init);
	}) as unknown as typeof fetch;
	return {
		urls,
		ctx: {
			fetcher,
			logger: silentLogger,
			settings: {
				botName: "Pingou",
				aliases: [],
				timeZone: "America/Bogota",
				forumReplyMin: 15,
				awayBreaks: false,
				retentionDays: 30,
				...settings,
			},
		},
	};
}

const BING = `<li class="b_algo"><h2><a href="https://www.bing.com/ck/a?u=a1${Buffer.from(
	"https://react.dev/versions",
)
	.toString("base64")
	.replace(/\+/g, "-")
	.replace(
		/\//g,
		"_",
	)}">React &amp; versions</a></h2><p>Latest react release notes</p></li><li class="b_algo"><h2><a href="https://otro.com">Nada</a></h2><p>cocina</p></li>`;

describe("pingou web search", () => {
	test("uses Tavily when there is a key", async () => {
		const { ctx } = web(
			[
				[
					/tavily/,
					() => Response.json({ results: [{ title: "T", url: "https://u", content: "c" }] }),
				],
			],
			{
				tavilyKey: "k",
			},
		);
		expect(await searchWeb(ctx, "react")).toContain("https://u");
		const empty = web([[/tavily/, () => Response.json({ results: [] })]], { tavilyKey: "k" });
		expect(await searchWeb(empty.ctx, "react")).toBe("Sin resultados");
		expect(await searchWeb(ctx, "")).toContain("vacía");
	});

	test("reads Bing results and unwraps links", async () => {
		const { ctx } = web([[/bing/, () => new Response(BING)]]);
		const result = await searchBing(ctx, "react versions");
		expect(result).toContain("https://react.dev/versions");
		expect(result).toContain("React & versions");
		expect(result).not.toContain("cocina");
		expect(await searchWeb(ctx, "react versions")).toContain("leer_url");
	});

	test("retries with the proper names when the first search finds nothing", async () => {
		let calls = 0;
		const { ctx, urls } = web([
			[
				/bing/,
				() => {
					calls++;
					return new Response(calls === 1 ? "" : BING);
				},
			],
		]);
		expect(await searchWeb(ctx, "latest react version 2026")).toContain("react.dev");
		expect(decodeURIComponent(urls[1] ?? "")).toContain("q=react");
		const nothing = web([[/bing/, () => new Response("")]]);
		expect(await searchWeb(nothing.ctx, "react")).toContain("Sin resultados");
	});
});

describe("pingou pages and GitHub", () => {
	test("reads public pages through the reader and blocks internal ones", async () => {
		const { ctx } = web([[/r\.jina\.ai/, () => new Response("contenido de la página")]]);
		expect(await readUrl(ctx, "https://example.com")).toBe("contenido de la página");
		expect(await readUrl(ctx, "example.com")).toContain("http");
		expect(await readUrl(ctx, "http://localhost:3000")).toContain("no es pública");
	});

	test("reads GitHub files, issues and repos", async () => {
		const { ctx } = web([
			[/raw\.githubusercontent\.com\/a\/b\/main\/x\.ts/, () => new Response("const x = 1")],
			[
				/api\.github\.com\/repos\/a\/b\/issues\/7\/comments/,
				() => Response.json([{ user: { login: "leo" }, body: "lo mismo" }]),
			],
			[
				/api\.github\.com\/repos\/a\/b\/issues\/7/,
				() => Response.json({ title: "Bug", state: "open", body: "falla" }),
			],
			[
				/api\.github\.com\/repos\/a\/b$/,
				() =>
					Response.json({
						full_name: "a/b",
						description: "repo",
						stargazers_count: 3,
						language: "TS",
						pushed_at: "2026-01-01T00:00:00Z",
					}),
			],
			[/README\.md/, () => new Response("# Hola")],
		]);
		expect(await readGithub(ctx, "https://github.com/a/b/blob/main/x.ts")).toBe("const x = 1");
		const issue = await readGithub(ctx, "https://github.com/a/b/issues/7");
		expect(issue).toContain("#7 Bug (open)");
		expect(issue).toContain("leo: lo mismo");
		expect(await readGithub(ctx, "https://github.com/a/b")).toContain("a/b: repo (3 estrellas");
		expect(await readUrl(ctx, "https://github.com/a/b")).toContain("# Hola");
		expect(await readGithub(ctx, "https://gitlab.com/a/b")).toContain("no es un link");
	});

	test("falls back to the page when the API fails", async () => {
		const { ctx } = web([[/r\.jina\.ai/, () => new Response("página del repo")]]);
		expect(await readGithub(ctx, "https://github.com/a/b")).toBe("página del repo");
		const down = web([]);
		expect(await readGithub(down.ctx, "https://github.com/a/b")).toContain("No pude leerlo");
	});
});

describe("pingou versions", () => {
	test("asks each official source", async () => {
		const { ctx } = web([
			[
				/registry\.npmjs/,
				() =>
					Response.json({
						"dist-tags": { latest: "19.2.0" },
						time: { "19.2.0": "2026-01-02T00:00:00Z" },
					}),
			],
			[
				/pypi/,
				() =>
					Response.json({
						info: { version: "5.2" },
						releases: { "5.2": [{ upload_time: "2026-02-01T00:00:00" }] },
					}),
			],
			[
				/crates/,
				() =>
					Response.json({
						crate: { max_stable_version: "1.0.0", updated_at: "2026-01-05T00:00:00Z" },
					}),
			],
			[
				/api\.github\.com\/repos\/oven-sh\/bun\/releases/,
				() => Response.json({ tag_name: "bun-v1.3.6", published_at: "2026-01-10T00:00:00Z" }),
			],
			[
				/endoflife/,
				() =>
					Response.json([
						{
							cycle: "24",
							latest: "24.1.0",
							latestReleaseDate: "2026-01-01",
							lts: true,
							eol: "2028-04-30",
						},
					]),
			],
		]);
		expect(await packageVersion(ctx, "npm", "react")).toContain("19.2.0 (publicada 2026-01-02)");
		expect(await packageVersion(ctx, "pypi", "django")).toContain("5.2 (publicada 2026-02-01)");
		expect(await packageVersion(ctx, "crates", "serde")).toContain("1.0.0");
		expect(await packageVersion(ctx, "github", "https://github.com/oven-sh/bun/")).toContain(
			"bun-v1.3.6",
		);
		expect(await packageVersion(ctx, "producto", "node")).toContain("24 (LTS): 24.1.0");
		expect(await packageVersion(ctx, "npm", "")).toContain("falta el nombre");
	});

	test("reports missing packages and failures", async () => {
		const { ctx } = web([
			[/registry\.npmjs/, () => Response.json({})],
			[/pypi/, () => Response.json({ info: {} })],
			[/crates/, () => Response.json({})],
			[/releases\/latest/, () => Response.json({})],
		]);
		expect(await packageVersion(ctx, "npm", "nada")).toBe("No encontré ese paquete");
		expect(await packageVersion(ctx, "pypi", "nada")).toBe("No encontré ese paquete");
		expect(await packageVersion(ctx, "crates", "nada")).toBe("No encontré ese crate");
		expect(await packageVersion(ctx, "github", "a/b")).toBe("Ese repo no tiene releases");
		expect(await packageVersion(ctx, "producto", "nada")).toContain("buscar_web");
	});
});

describe("pingou code runner and GIFs", () => {
	beforeEach(() => resetCompilers());

	test("runs code on Wandbox", async () => {
		const { ctx, urls } = web([
			[
				/list\.json/,
				() =>
					Response.json([
						{ name: "cpython-head", language: "Python" },
						{ name: "cpython-3.13", language: "Python" },
						{ name: "gcc-head", language: "C" },
					]),
			],
			[/compile\.json/, () => Response.json({ status: "0", program_output: "hola\n" })],
		]);
		const result = await runCode(ctx, "py", "print('hola')");
		expect(result).toContain("cpython-3.13, código de salida 0");
		expect(result).toContain("salida:\nhola");
		expect(await runCode(ctx, "c", "int main(){}")).toContain("gcc-head");
		expect(await runCode(ctx, "cobol", "x")).toContain("no puedo ejecutar");
		expect(await runCode(ctx, "py", "  ")).toContain("no hay código");
		expect(urls.filter((url) => url.includes("list.json"))).toHaveLength(1);
	});

	test("finds a GIF only with a Tenor key", async () => {
		const none = web([]);
		expect(await findGif(none.ctx, "ok", () => 0)).toBeNull();
		const { ctx } = web(
			[[/tenor/, () => Response.json({ results: [{ itemurl: "https://tenor.com/x" }] })]],
			{
				tenorKey: "k",
			},
		);
		expect(await findGif(ctx, "ok", () => 0)).toBe("https://tenor.com/x");
	});
});
