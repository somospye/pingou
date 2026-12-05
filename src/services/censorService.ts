import { readFile } from "node:fs/promises";
import type { Logger } from "@/core/logger";
import type { CommunityRepository } from "@/repositories/communityRepository";

const LEET: Record<string, string> = {
	"0": "o",
	"1": "i",
	"3": "e",
	"4": "a",
	"5": "s",
	"7": "t",
	"@": "a",
	"!": "i",
	$: "s",
	"|": "i",
	"+": "t",
	"€": "e",
};

const SEPARATORS = new Set([".", "-", "_", "*"]);

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeWithMap(text: string): { normalized: string; indexMap: number[] } {
	let normalized = "";
	const indexMap: number[] = [];
	for (let index = 0; index < text.length; index += 1) {
		const stripped = text
			.charAt(index)
			.toLowerCase()
			.normalize("NFD")
			.replace(/[\u0300-\u036f]/g, "");
		const mapped = LEET[stripped] ?? stripped;
		if (SEPARATORS.has(mapped)) continue;
		for (const char of mapped) {
			if (
				normalized.length >= 2 &&
				normalized[normalized.length - 1] === char &&
				normalized[normalized.length - 2] === char
			) {
				continue;
			}
			normalized += char;
			indexMap.push(index);
		}
	}
	return { normalized, indexMap };
}

export class CensorService {
	private words: string[] = [];
	private pattern: RegExp | null = null;

	constructor(
		private readonly repo: CommunityRepository,
		private readonly logger: Logger,
		private readonly legacyPath = "./censorWords.json",
	) {}

	/** Loads words from the DB; imports the legacy JSON once if the table is empty. */
	async init(): Promise<void> {
		let words = await this.repo.listCensorWords();
		if (words.length === 0) {
			const imported = await this.readLegacyFile();
			if (imported.length > 0) {
				await this.repo.importCensorWords(imported);
				words = await this.repo.listCensorWords();
			}
		}
		this.setWords(words);
	}

	private async readLegacyFile(): Promise<string[]> {
		try {
			const raw = await readFile(this.legacyPath, "utf8");
			const parsed: unknown = JSON.parse(raw);
			return Array.isArray(parsed)
				? parsed.filter(
						(item): item is string => typeof item === "string" && item.trim().length > 0,
					)
				: [];
		} catch {
			return [];
		}
	}

	private setWords(words: readonly string[]): void {
		this.words = [...new Set(words.map((word) => word.trim().toLowerCase()).filter(Boolean))];
		this.pattern = null;
	}

	get list(): readonly string[] {
		return this.words;
	}

	private get compiled(): RegExp | null {
		if (this.words.length === 0) return null;
		if (!this.pattern) {
			const alternatives = [...this.words]
				.sort((a, b) => b.length - a.length)
				.map(escapeRegExp)
				.join("|");
			this.pattern = new RegExp(`\\b(?:${alternatives})[a-záéíóúüñ]*`, "g");
		}
		return this.pattern;
	}

	censor(content: string): string | null {
		const pattern = this.compiled;
		if (!pattern || !content) return null;
		const { normalized, indexMap } = normalizeWithMap(content);
		const matches = [...normalized.matchAll(pattern)];
		if (matches.length === 0) return null;

		let censored = content;
		for (const match of matches.reverse()) {
			const start = indexMap[match.index ?? -1];
			const last = indexMap[(match.index ?? 0) + match[0].length - 1];
			if (start === undefined || last === undefined) continue;
			const length = last + 1 - start;
			const replacement =
				length <= 2
					? "\\*".repeat(length)
					: `${censored.charAt(start)}${"\\*".repeat(length - 2)}${censored.charAt(last)}`;
			censored = censored.slice(0, start) + replacement + censored.slice(last + 1);
		}
		return censored;
	}

	async addWord(word: string): Promise<boolean> {
		const clean = word.trim();
		if (!clean) return false;
		const exists = this.words.some((item) => item.toLowerCase() === clean.toLowerCase());
		if (exists) return false;
		const added = await this.repo.addCensorWord(clean);
		if (added) this.setWords([...this.words, clean]);
		else this.logger.debug({ word: clean }, "censor word already existed in DB");
		return added;
	}
}

export { normalizeWithMap };
