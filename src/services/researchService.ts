import { isIP } from "node:net";
import { CONFIG } from "@/config";
import type { Logger } from "@/core/logger";
import type { AiSource } from "@/core/types";

const JINA_BASE = "https://r.jina.ai/";
const PRIVATE_V4 =
	/^(?:0\.|10\.|127\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;

export interface ResearchOptions {
	maxSources?: number;
	fetchMaxChars?: number;
	timeoutMs?: number;
	maxCandidates?: number;
}

export interface ResearchResult {
	sources: AiSource[];
}

export class ResearchService {
	private readonly maxSources: number;
	private readonly fetchMaxChars: number;
	private readonly timeoutMs: number;
	private readonly maxCandidates: number;

	constructor(
		private readonly logger: Logger,
		private readonly fetcher: typeof fetch = fetch,
		options: ResearchOptions = {},
	) {
		this.maxSources = options.maxSources ?? 2;
		this.fetchMaxChars = options.fetchMaxChars ?? 5_000;
		this.timeoutMs = options.timeoutMs ?? 5_000;
		this.maxCandidates = options.maxCandidates ?? 5;
	}

	async research(queries: readonly string[]): Promise<ResearchResult> {
		if (queries.length === 0) return { sources: [] };
		const serps = await Promise.all(queries.map((query) => this.search(query)));
		const urls = [...new Set(serps.flat())];
		const ranked = this.rankUrls(urls).slice(0, this.maxSources);
		if (ranked.length === 0) return { sources: [] };

		const fetched = await Promise.all(
			ranked.map(async (url) => {
				const content = await this.fetchMarkdown(url);
				return content ? { url, content } : null;
			}),
		);
		const sources = fetched.filter((source): source is AiSource => source !== null);
		this.logger.info(
			{ queries: queries.length, urls: urls.length, sources: sources.length },
			"research done",
		);
		return { sources };
	}

	rankUrls(urls: readonly string[]): string[] {
		const score = (url: string): number => {
			const lower = url.toLowerCase();
			return CONFIG.AI.URL_RANKING.reduce(
				(total, rule) => (rule.pattern.test(lower) ? total + rule.score : total),
				0,
			);
		};
		return [...urls].sort((a, b) => score(b) - score(a));
	}

	isSafeUrl(raw: string): boolean {
		try {
			const url = new URL(raw);
			if (url.protocol !== "http:" && url.protocol !== "https:") return false;
			if (url.username || url.password) return false;
			const hostname = url.hostname.toLowerCase();
			if (
				hostname === "localhost" ||
				hostname.endsWith(".local") ||
				hostname.endsWith(".internal")
			) {
				return false;
			}
			if (hostname === "[::1]" || hostname === "::1") return false;
			const version = isIP(hostname);
			if (version === 4) return !PRIVATE_V4.test(hostname);
			if (version === 6) {
				return !/^(?:fc|fd|fe80|ff)/i.test(hostname.replaceAll(":", ""));
			}
			return true;
		} catch {
			return false;
		}
	}

	private async search(query: string): Promise<string[]> {
		const target = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`;
		const text = await this.fetchText(`${JINA_BASE}${target}`, "text/plain");
		if (!text) return [];
		const urls: string[] = [];
		for (const match of text.matchAll(/uddg=([^&\s")\]]+)/g)) {
			const raw = match[1];
			if (!raw) continue;
			try {
				const decoded = decodeURIComponent(raw);
				if (this.isSafeUrl(decoded)) urls.push(decoded);
			} catch {
				// Ignore malformed redirect targets.
			}
		}
		return [...new Set(urls)].slice(0, this.maxCandidates);
	}

	private async fetchMarkdown(url: string): Promise<string | null> {
		if (!this.isSafeUrl(url)) return null;
		const text = await this.fetchText(`${JINA_BASE}${url}`, "text/markdown, text/plain");
		return text ? text.slice(0, this.fetchMaxChars).trim() || null : null;
	}

	private async fetchText(url: string, accept: string): Promise<string | null> {
		try {
			const response = await this.fetcher(url, {
				headers: { Accept: accept },
				signal: AbortSignal.timeout(this.timeoutMs),
			});
			if (!response.ok) return null;
			return await response.text();
		} catch (error) {
			this.logger.debug({ error }, "research fetch failed");
			return null;
		}
	}
}
