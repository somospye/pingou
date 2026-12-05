import { describe, expect, test } from "bun:test";
import { silentLogger } from "@/core/logger";
import { ResearchService } from "@/services/researchService";

function response(body: string, ok = true): Response {
	return new Response(body, { status: ok ? 200 : 500 });
}

describe("research", () => {
	test("rejects SSRF targets", () => {
		const service = new ResearchService(silentLogger);
		expect(service.isSafeUrl("http://localhost:3000")).toBe(false);
		expect(service.isSafeUrl("http://127.0.0.1")).toBe(false);
		expect(service.isSafeUrl("http://192.168.1.10")).toBe(false);
		expect(service.isSafeUrl("http://169.254.169.254/latest")).toBe(false);
		expect(service.isSafeUrl("file:///etc/passwd")).toBe(false);
		expect(service.isSafeUrl("https://example.com/docs")).toBe(true);
	});

	test("ranks official docs first", () => {
		const service = new ResearchService(silentLogger);
		const ranked = service.rankUrls([
			"https://pinterest.com/x",
			"https://github.com/a/b",
			"https://docs.example.com/guide",
			"https://example.com/?utm_source=x",
		]);
		expect(ranked[0]).toContain("docs.example.com");
		expect(ranked.at(-1)).toContain("pinterest");
	});

	test("searches DDG through Jina and fetches markdown", async () => {
		const requested: string[] = [];
		const fetcher = (async (input: string) => {
			requested.push(input);
			if (input.includes("duckduckgo")) {
				return response(
					'result <a href="/l/?uddg=https%3A%2F%2Fdocs.example.com%2Fpage">docs</a> and <a href="/l/?uddg=https%3A%2F%2Fspam.example.net%2Fx">spam</a>',
				);
			}
			return response("# Documentación\nContenido útil");
		}) as unknown as typeof fetch;

		const service = new ResearchService(silentLogger, fetcher, { maxSources: 2 });
		const result = await service.research(["example docs"]);
		expect(result.sources).toHaveLength(2);
		expect(result.sources[0]?.content).toContain("Documentación");
		expect(requested.some((url) => url.includes("duckduckgo"))).toBe(true);
	});

	test("returns empty on fetch failures", async () => {
		const fetcher = (async () => response("", false)) as unknown as typeof fetch;
		const service = new ResearchService(silentLogger, fetcher);
		expect(await service.research(["x"])).toEqual({ sources: [] });
	});
});
