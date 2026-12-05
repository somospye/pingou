import { describe, expect, test } from "bun:test";
import { chunk, isSnowflake, newId, shortId } from "@/core/ids";
import { commandMention } from "@/utils/commandMention";

describe("ids", () => {
	test("validates snowflakes", () => {
		expect(isSnowflake("123456789012345678")).toBe(true);
		expect(isSnowflake("123")).toBe(false);
		expect(isSnowflake(123)).toBe(false);
	});

	test("chunks arrays", () => {
		expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
		expect(() => chunk([], 0)).toThrow();
	});

	test("generates ids", () => {
		expect(newId()).toHaveLength(36);
		expect(shortId(8)).toHaveLength(8);
	});
});

describe("command mentions", () => {
	test("resolves and caches mentions", async () => {
		const client = {
			applicationId: "app",
			proxy: {
				applications: () => ({
					commands: { get: async () => [{ id: "1", name: "olvidar" }] },
				}),
			},
		};
		const mention = await commandMention(client as never, "olvidar");
		expect(mention).toBe("</olvidar:1>");
		expect(await commandMention(client as never, "olvidar")).toBe("</olvidar:1>");
	});

	test("falls back to a plain command", async () => {
		const client = {
			applicationId: "app",
			proxy: {
				applications: () => ({
					commands: {
						get: async () => {
							throw new Error("x");
						},
					},
				}),
			},
		};
		expect(await commandMention(client as never, "desconocido")).toBe("/desconocido");
	});
});
