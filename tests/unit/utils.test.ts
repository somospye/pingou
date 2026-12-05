import { describe, expect, test } from "bun:test";
import { estimateComplexity, needsFreshInfo } from "@/utils/aiComplexity";
import { cleanAiText, splitForDiscord, withSingleSource } from "@/utils/aiReply";
import { getPeriodStart } from "@/utils/date";
import {
	formatDuration,
	formatDurationForModEmbed,
	parseDurationToSeconds,
} from "@/utils/duration";
import { cleanString } from "@/utils/string";

describe("duration", () => {
	test("parses supported units", () => {
		expect(parseDurationToSeconds("1s")).toBe(1);
		expect(parseDurationToSeconds("2h")).toBe(7200);
		expect(parseDurationToSeconds("1mo")).toBe(2_592_000);
		expect(parseDurationToSeconds("1y")).toBe(31_536_000);
	});

	test("rejects invalid input", () => {
		expect(parseDurationToSeconds("1h30m")).toBeNull();
		expect(parseDurationToSeconds("abc")).toBeNull();
		expect(parseDurationToSeconds("0")).toBeNull();
		expect(parseDurationToSeconds("9999999y")).toBeNull();
	});

	test("formats durations", () => {
		expect(formatDuration(30)).toBe("30s");
		expect(formatDuration(120)).toBe("2m");
		expect(formatDuration(7200)).toBe("2h");
		expect(formatDuration(172800)).toBe("2d");
		expect(formatDuration(5_184_000)).toBe("2mo");
		expect(formatDuration(63_072_000)).toBe("2y");
		expect(formatDurationForModEmbed(3660)).toBe("1h 1m");
	});
});

describe("date", () => {
	test("weekly is a rolling window", () => {
		const now = new Date("2026-03-10T12:00:00.000Z");
		expect(getPeriodStart("weekly", now).toISOString()).toBe("2026-03-03T12:00:00.000Z");
	});

	test("monthly clamps the day", () => {
		const now = new Date("2026-03-31T12:00:00.000Z");
		expect(getPeriodStart("monthly", now).toISOString()).toBe("2026-02-28T12:00:00.000Z");
	});

	test("all is the epoch", () => {
		expect(getPeriodStart("all").getTime()).toBe(0);
	});
});

describe("cleanString", () => {
	test("dedents and preserves blank lines", () => {
		const value = cleanString`\n		line one\n\n		line two\n	`;
		expect(value).toBe("line one\n\nline two");
	});
});

describe("discord text", () => {
	test("splits by 2000 chars and keeps chunks bounded", () => {
		const chunks = splitForDiscord("a".repeat(4500));
		expect(chunks.length).toBeGreaterThan(1);
		for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(2000);
	});

	test("keeps emoji intact", () => {
		const text = `${"😀".repeat(1200)}`;
		const chunks = splitForDiscord(text);
		expect(chunks.join("")).toBe(text);
	});

	test("closes and reopens fences", () => {
		const text = `\`\`\`ts\n${"const x = 1;\n".repeat(200)}\`\`\``;
		const chunks = splitForDiscord(text);
		expect(chunks.length).toBeGreaterThan(1);
		expect(chunks[0]?.trimEnd().endsWith("```")).toBe(true);
		expect(chunks[1]?.startsWith("```ts")).toBe(true);
	});

	test("removes citations outside code and hides previews", () => {
		const input = "Mirá [1] esto [2] y https://example.com\n```ts\nconst a = [1];\n```";
		const output = cleanAiText(input);
		expect(output).toContain("Mirá esto y <https://example.com>");
		expect(output).toContain("const a = [1];");
	});

	test("adds a single source", () => {
		expect(withSingleSource("hola", ["https://a.dev"])).toBe("hola\n-# Fuente: <https://a.dev>");
		expect(withSingleSource("hola", ["a", "b"])).toBe("hola");
	});
});

describe("complexity and freshness", () => {
	test("detects complex questions", () => {
		expect(estimateComplexity("```ts\nconst x = 1\n```")).toBe("complex");
		expect(estimateComplexity("a".repeat(400))).toBe("complex");
		expect(estimateComplexity("revisá mi código, no funciona")).toBe("complex");
	});

	test("detects simple questions", () => {
		expect(estimateComplexity("hola")).toBe("simple");
		expect(estimateComplexity("qué es un closure")).toBe("simple");
	});

	test("leaves mid questions undecided", () => {
		expect(estimateComplexity("cómo hago un formulario de contacto en html y css")).toBeNull();
	});

	test("detects fresh information", () => {
		expect(needsFreshInfo("qué pasó con la última versión de Bun")).toBe(true);
		expect(needsFreshInfo("cuánto cuesta el dólar hoy")).toBe(true);
		expect(needsFreshInfo("cómo invierto un string en python")).toBe(false);
	});
});
