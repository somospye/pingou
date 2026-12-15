import { describe, expect, test } from "bun:test";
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
