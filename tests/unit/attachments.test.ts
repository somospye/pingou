import { describe, expect, test } from "bun:test";
import { loadAttachments } from "@/utils/aiAttachments";

function fakeFetch(handler: (url: string) => Response): typeof fetch {
	return (async (url: string) => handler(url)) as unknown as typeof fetch;
}

describe("attachments", () => {
	test("loads images as data URLs", async () => {
		const result = await loadAttachments(
			[{ url: "https://cdn/x.png", filename: "x.png", contentType: "image/png", size: 3 }],
			{ fetcher: fakeFetch(() => new Response(new Uint8Array([1, 2, 3]))) },
		);
		expect(result.images[0]).toStartWith("data:image/png;base64,");
		expect(result.skipped).toEqual([]);
	});

	test("loads and truncates text files", async () => {
		const result = await loadAttachments(
			[{ url: "https://cdn/a.ts", filename: "a.ts", contentType: "text/plain", size: 10 }],
			{
				fetcher: fakeFetch(() => new Response("x".repeat(9000))),
				limits: { maxTextChars: 100 },
			},
		);
		expect(result.files[0]?.text).toHaveLength(100);
	});

	test("skips unsupported and oversized files", async () => {
		const result = await loadAttachments(
			[
				{
					url: "https://cdn/a.bin",
					filename: "a.bin",
					contentType: "application/octet-stream",
					size: 10,
				},
				{ url: "https://cdn/b.png", filename: "b.png", contentType: "image/png", size: 10_000_000 },
			],
			{ fetcher: fakeFetch(() => new Response("x")) },
		);
		expect(result.skipped).toEqual(["a.bin", "b.png"]);
	});

	test("skips HTTP errors", async () => {
		const result = await loadAttachments(
			[{ url: "https://cdn/x.png", filename: "x.png", contentType: "image/png", size: 1 }],
			{ fetcher: fakeFetch(() => new Response("no", { status: 404 })) },
		);
		expect(result.skipped).toEqual(["x.png"]);
	});
});
