import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { silentLogger } from "@/core/logger";
import { isSafePublicUrl } from "@/core/security/links";
import type { MessageRow } from "@/repositories/pingouRepository";
import { calledByName, mentionRule, structured, threadRule } from "@/services/pingou/addressing";
import { toolsWrittenAsText } from "@/services/pingou/agent";
import {
	dueFromDayHour,
	formatTime,
	shortDate,
	whenFromText,
	zonedParts,
} from "@/services/pingou/dates";
import {
	fetchTransport,
	LlmClient,
	LlmError,
	parseLooseJson,
	shortError,
	stripThinking,
} from "@/services/pingou/llm";
import { fileText, isAudio, isPdf, isTextFile, transcribe } from "@/services/pingou/media";
import { breaksFor, describeBreaks, isAway } from "@/services/pingou/presence";
import { persona, serverGuide } from "@/services/pingou/prompts";
import { isLevel, modelName, settingsFromEnv } from "@/services/pingou/settings";
import {
	chatParts,
	cleanText,
	dropRepeatedFillers,
	dropSpeakerPrefix,
	nearlySame,
	repeatedPhrase,
	styleIssue,
	VOSEO,
} from "@/services/pingou/style";
import {
	anchor,
	guessSituation,
	loadExamples,
	pickExamples,
	sameChannel,
} from "@/services/pingou/voice";

const TZ = "America/Bogota";
const ALIASES = ["pingou", "pingu", "pingüino", "pinguino", "pingo"];

function row(content: string, overrides: Partial<MessageRow> = {}): MessageRow {
	return {
		n: 1,
		id: `m-${content.length}-${Math.random()}`,
		channelId: "c",
		channelName: "chat",
		authorId: "u",
		authorName: "ana",
		isBot: false,
		content,
		replyTo: null,
		mentionsBot: false,
		isDm: false,
		createdAt: 0,
		...overrides,
	};
}

describe("pingou style", () => {
	test("cleans assistant phrases, headings and long dashes", () => {
		expect(cleanText("¡Claro! ## hola — mundo. Espero que te sirva", "Pingou")).toBe(
			"hola, mundo.",
		);
		expect(cleanText("Pingou (tú): ¿todo bien?", "Pingou")).toBe("todo bien?");
	});

	test("drops a copied speaker prefix only for known speakers", () => {
		expect(dropSpeakerPrefix("ana: te falta un ;", ["Pingou", "ana"])).toBe("te falta un ;");
		expect(dropSpeakerPrefix("nota: te falta un ;", ["ana"])).toBe("nota: te falta un ;");
		expect(dropSpeakerPrefix("sin prefijo", ["ana"])).toBe("sin prefijo");
	});

	test("detects near duplicates", () => {
		expect(nearlySame("listo, te aviso mañana a las 9", "listo te aviso mañana 9")).toBe(true);
		expect(nearlySame("ok", "ok")).toBe(true);
		expect(nearlySame("docker es genial", "python es lento")).toBe(false);
	});

	test("removes fillers and names it already used", () => {
		const result = dropRepeatedFillers("xd eso pasa, seba", ["jaja xd", "eso seba"], ["sebastian"]);
		expect(result.text).toBe("eso pasa");
		expect(result.dropped).toContain("xd");
		expect(dropRepeatedFillers("bro mira", [], []).text).toBe("bro mira");
		const emoji = dropRepeatedFillers("aquí ando a pie :pepedown:", ["típico :pepedown:"], []);
		expect(emoji.text).toBe("aquí ando a pie");
		expect(emoji.dropped).toContain(":pepedown:");
		expect(dropRepeatedFillers("bien :KEKW:", ["hola"], []).text).toBe("bien :KEKW:");
		const code = dropRepeatedFillers("xd mira\n```js\nlet a = 1\n```", ["xd"], []);
		expect(code.text).toBe("mira\n```js\nlet a = 1\n```");
	});

	test("finds repeated phrases but ignores code", () => {
		expect(
			repeatedPhrase("funciona en mi máquina no es excusa", [
				"funciona en mi máquina no es un estado",
			]),
		).toBe("funciona en mi máquina no");
		expect(repeatedPhrase("```a b c d e```", ["a b c d e"])).toBeNull();
		expect(repeatedPhrase("corto", [])).toBeNull();
		const nickname = "el usuario más exitoso del server";
		expect(repeatedPhrase(`imposible, ${nickname}`, [`ok ${nickname}`])).toBe(
			"el usuario más exitoso del",
		);
		expect(
			repeatedPhrase(`imposible, ${nickname}`, [`ok ${nickname}`], [`llámame ${nickname}`]),
		).toBeNull();
	});

	test("splits a reply into chat messages without breaking code or lists", () => {
		expect(chatParts("hola")).toEqual(["hola"]);
		expect(chatParts("uno\n\n  dos  \ntres")).toEqual(["uno", "dos", "tres"]);
		expect(chatParts("mira:\n```py\nprint(1)\n\nprint(2)\n```\nlisto")).toEqual([
			"mira:",
			"```py\nprint(1)\n\nprint(2)\n```",
			"listo",
		]);
		expect(chatParts("pasos:\n- uno\n- dos\n1. tres\nfin")).toEqual([
			"pasos:",
			"- uno\n- dos\n1. tres",
			"fin",
		]);
		expect(chatParts("usa `x` y ```y``` así")).toEqual(["usa `x` y ```y``` así"]);
		expect(chatParts("a\nb\nc\nd\ne\nf")).toEqual(["a", "b", "c", "d\ne\nf"]);
		expect(chatParts("abierto:\n```js\nlet a")).toEqual(["abierto:", "```js\nlet a"]);
	});

	test("asks to rewrite voseo, foreign characters and echoes", () => {
		const state = { allowVos: false, vosWarnings: 0, repeatWarned: false };
		expect(styleIssue("fijate en la consola", state, [])).toContain("vos");
		expect(styleIssue("fijate", state, [])).toContain("vos");
		expect(styleIssue("fijate", state, [])).toBeNull();
		expect(styleIssue("hola 你好", state, [])).toContain("otro idioma");
		expect(styleIssue("uno dos tres cuatro cinco", state, ["uno dos tres cuatro cinco"])).toContain(
			"repetiste",
		);
		expect(
			styleIssue("uno dos tres cuatro cinco", state, ["uno dos tres cuatro cinco"]),
		).toBeNull();
		expect(VOSEO.test("tenés razón")).toBe(true);
		expect(VOSEO.test("tenemos razón")).toBe(false);
	});
});

describe("pingou dates", () => {
	const now = Date.parse("2026-03-10T20:00:00.000Z"); // martes 15:00 en Bogotá

	test("reads zoned parts", () => {
		expect(zonedParts(new Date(now), TZ)).toMatchObject({ h: 15, min: 0, weekday: 2 });
	});

	test("computes day and hour in the bot zone", () => {
		expect(dueFromDayHour("mañana", "09:00", now, TZ)).toBe(Date.parse("2026-03-11T14:00:00.000Z"));
		expect(dueFromDayHour("", "09:00", now, TZ)).toBe(Date.parse("2026-03-11T14:00:00.000Z"));
		expect(dueFromDayHour("hoy", "18:30", now, TZ)).toBe(Date.parse("2026-03-10T23:30:00.000Z"));
		expect(dueFromDayHour("pasado mañana", "", now, TZ)).toBe(
			Date.parse("2026-03-12T14:00:00.000Z"),
		);
		expect(dueFromDayHour("martes", "10:00", now, TZ)).toBe(Date.parse("2026-03-17T15:00:00.000Z"));
		expect(dueFromDayHour("2026-04-01", "08:15", now, TZ)).toBe(
			Date.parse("2026-04-01T13:15:00.000Z"),
		);
		expect(dueFromDayHour("algún día", "", now, TZ)).toBe("error");
		expect(dueFromDayHour("hoy", "25:00", now, TZ)).toBe("error");
		expect(dueFromDayHour("hoy", "nueve", now, TZ)).toBe("error");
	});

	test("reads dates from the message", () => {
		expect(whenFromText("recuérdame mañana a las 9 de la mañana", now, TZ)).toBe(
			Date.parse("2026-03-11T14:00:00.000Z"),
		);
		expect(whenFromText("avísame el viernes a las 6 de la tarde", now, TZ)).toBe(
			Date.parse("2026-03-13T23:00:00.000Z"),
		);
		expect(whenFromText("a la una", now, TZ)).toBe(Date.parse("2026-03-11T06:00:00.000Z"));
		expect(whenFromText("recuérdame en 2 horas", now, TZ)).toBeNull();
		expect(whenFromText("recuérdame lo del examen", now, TZ)).toBeNull();
	});

	test("formats times", () => {
		expect(formatTime(now, TZ)).toBe("15:00");
		expect(shortDate(now, TZ)).toContain("10/3");
	});
});

describe("pingou presence", () => {
	test("breaks are stable for a day and can be disabled", () => {
		const day = new Date("2026-03-10T20:00:00.000Z");
		const breaks = breaksFor(day, TZ);
		expect(breaks.length).toBeGreaterThanOrEqual(4);
		expect(breaksFor(day, TZ)).toEqual(breaks);
		expect(describeBreaks(day, TZ).split(", ").length).toBe(breaks.length);
		expect(isAway(day, TZ, false)).toBe(false);
		const first = breaks[0];
		if (!first) throw new Error("sin pausas");
		const during = new Date(Date.parse("2026-03-10T05:00:00.000Z") + (first.start + 1) * 60_000);
		expect(isAway(during, TZ, true)).toBe(true);
	});
});

describe("pingou voice", () => {
	test("loads examples only from a valid file", () => {
		const dir = mkdtempSync(join(tmpdir(), "pingou-"));
		expect(loadExamples(dir)).toEqual([]);
		writeFileSync(join(dir, "ejemplos.json"), "{ roto");
		expect(loadExamples(dir)).toEqual([]);
		writeFileSync(join(dir, "ejemplos.json"), JSON.stringify({ no: "lista" }));
		expect(loadExamples(dir)).toEqual([]);
		writeFileSync(
			join(dir, "ejemplos.json"),
			JSON.stringify([
				{ situacion: "ayuda", canal: "#ayuda", lineas: ["a: hola"] },
				{ roto: true },
			]),
		);
		expect(loadExamples(dir)).toHaveLength(1);
	});

	test("matches channel names and guesses the situation", () => {
		expect(sameChannel("💬┊chat-offtopic", "offtopic")).toBe(true);
		expect(sameChannel("ayuda", "memes")).toBe(false);
		expect(guessSituation([row("me siento mal")])).toBe("alguien_mal");
		expect(guessSituation([row("me contrataron!")])).toBe("noticia");
		expect(guessSituation([row("alguien sabe por qué da error?")])).toBe("ayuda");
		expect(guessSituation([row("rust vs go")])).toBe("debate");
		expect(guessSituation([row("jajaja")])).toBe("chiste");
		expect(guessSituation([row("buenas")])).toBe("charla");
	});

	test("picks up to four examples and builds the anchor", () => {
		const all = [
			{ situacion: "ayuda", canal: "#💬┊chat-offtopic", lineas: ["a: 1"] },
			{ situacion: "ayuda", canal: "#x", lineas: ["a: 2"] },
			{ situacion: "ayuda", canal: "#y", lineas: ["a: 3"] },
			{ situacion: "chiste", canal: "#offtopic", lineas: ["a: 4"] },
			{ situacion: "charla", canal: "#z", lineas: ["a: 5"] },
		];
		const picked = pickExamples(all, "offtopic", "ayuda", () => 0.3);
		expect(picked).toHaveLength(4);
		expect(pickExamples([], "x", "y")).toEqual([]);
		expect(anchor("chat-programadores")).toContain("28 caracteres");
		expect(anchor("random")).toContain("22 caracteres");
	});

	test("persona and guide use the bot name", () => {
		expect(persona("Pingu")).toContain("Eres Pingu");
		expect(persona("Pingu", "GLM 5.3 Flash")).toContain("piensas con GLM 5.3 Flash");
		expect(persona("Pingu")).toContain("piensas con un modelo de lenguaje");
		expect(serverGuide("Pingu")).toContain("Pingu no lee los hilos");
	});
});

describe("pingou addressing rules", () => {
	test("recognizes the bot name and nicknames", () => {
		expect(calledByName("oye pingu", ALIASES)).toBe(true);
		expect(calledByName("pinguo ayuda", ALIASES)).toBe(true);
		expect(calledByName("hola a todos", ALIASES)).toBe(false);
	});

	test("decides only clear cases", () => {
		expect(mentionRule("@Pingou qué es docker", ALIASES)).toBe("habla");
		expect(mentionRule("dale pingou", ALIASES)).toBe("habla");
		expect(mentionRule("gracias, pingou", ALIASES)).toBe("habla");
		expect(mentionRule("dile a pingou que se calle", ALIASES)).toBe("nombra");
		expect(mentionRule("@ana mira lo que dijo pingou", ALIASES)).toBe("nombra");
		expect(mentionRule("hola a todos", ALIASES)).toBe("nombra");
		expect(mentionRule("pingou es un bot", ALIASES)).toBe("dudoso");
		expect(mentionRule("bien hecho pingou", ALIASES)).toBe("dudoso");
	});

	test("decides clear thread turns without the model", () => {
		const question = row("no me anda npm", { id: "q", authorId: "ana" });
		const answer = row("borra node_modules", { id: "b", isBot: true, authorId: "bot" });
		const rows = [question, answer];
		const from = (authorId: string, content: string) => ({ id: "x", authorId, content });
		expect(threadRule(rows, from("ana", "sigue igual"), "ana")).toBe("conmigo");
		expect(threadRule(rows, from("ana", "gracias, ya funcionó"), "ana")).toBe("cierre");
		expect(threadRule(rows, from("ana", "ok pero sigue sin funcionar"), "ana")).toBe("conmigo");
		expect(threadRule(rows, from("leo", "a mí me pasa igual"), "ana")).toBe("dudoso");
		const others = [...rows, row("prueba con pnpm", { id: "c", authorId: "leo" })];
		expect(threadRule(others, from("ana", "gracias leo"), "ana")).toBe("otros");
		expect(threadRule([question], from("ana", "hola?"), "ana")).toBe("dudoso");
		const replied = [question, row("dime", { id: "d", isBot: true, replyTo: "q" })];
		expect(threadRule(replied, from("ana", "el error es este"), null)).toBe("conmigo");
	});

	test("reads tools the model wrote as text", () => {
		expect(toolsWrittenAsText("hola, todo bien")).toBeNull();
		expect(
			toolsWrittenAsText(
				'en #32\nenviar_mensaje: "uno"\nenviar_mensaje("dos")\nenviar_mensaje({"texto":"tres"})\nenviar_mensaje: cuatro',
			),
		).toEqual({ texts: ["uno", "dos", "tres", "cuatro"], replyRef: 32 });
		expect(toolsWrittenAsText("quedarse_callado")).toEqual({ texts: [], replyRef: undefined });
	});

	test("structures the conversation for the classifier", () => {
		const first = row("hola", { id: "a" });
		const reply = row("qué tal", { id: "b", authorName: "leo", replyTo: "a" });
		const bot = row("bien", { id: "c", isBot: true, replyTo: "b" });
		const text = structured([first, reply, bot], "b", "Pingou");
		expect(text).toContain(">>> leo (respondiendo a ana): qué tal");
		expect(text).toContain("Pingou (el bot) (respondiendo a leo): bien");
	});
});

describe("pingou model client", () => {
	test("parses loose JSON and strips thinking", () => {
		expect(parseLooseJson<{ a: number }>('```json\n{"a": 1}\n```')).toEqual({ a: 1 });
		expect(parseLooseJson<{ a: number }>('dice: {"a": 2} listo')).toEqual({ a: 2 });
		expect(parseLooseJson("nada")).toBeNull();
		expect(parseLooseJson("{roto}")).toBeNull();
		expect(stripThinking("<think>mmm</think> hola")).toBe("hola");
		expect(stripThinking(null)).toBeNull();
		expect(shortError(new LlmError("timeout", 0))).toBe("timeout");
		expect(shortError(new LlmError("caído", 503))).toBe("503 caído");
		expect(shortError(new Error("x"))).toBe("x");
		expect(shortError("raro")).toBe("raro");
	});

	test("the transport sends the routing body and maps errors", async () => {
		const calls: Array<{ url: string; body: unknown }> = [];
		const ok = fetchTransport("https://router.test/v1/", "key", (async (
			url: string,
			init?: RequestInit,
		) => {
			calls.push({ url, body: JSON.parse(String(init?.body)) });
			return Response.json({ choices: [{ message: { content: "hola" } }] });
		}) as unknown as typeof fetch);
		expect((await ok({ model: "m" }, 1000)).choices?.[0]?.message?.content).toBe("hola");
		expect(calls[0]?.url).toBe("https://router.test/v1/chat/completions");

		const failing = fetchTransport(
			"https://router.test/v1",
			"key",
			(async () => new Response("saturado", { status: 503 })) as unknown as typeof fetch,
		);
		await expect(failing({}, 1000)).rejects.toMatchObject({ status: 503 });

		const timeout = fetchTransport("https://router.test/v1", "key", (async () => {
			const error = new Error("t");
			error.name = "TimeoutError";
			throw error;
		}) as unknown as typeof fetch);
		await expect(timeout({}, 1000)).rejects.toMatchObject({ message: "timeout" });
	});

	test("routes text and images to their providers and keeps ZDR", async () => {
		const bodies: Array<Record<string, unknown>> = [];
		let calls = 0;
		const usage = {
			usageOn: async () => ({ calls }),
			countCall: async () => {
				calls++;
			},
		};
		let fail429 = true;
		const client = new LlmClient({
			transport: async (body) => {
				bodies.push(body);
				if (fail429) {
					fail429 = false;
					throw new LlmError("límite", 429);
				}
				return { choices: [{ message: { content: "<think>x</think>ok" } }] };
			},
			model: "z-ai/glm-5.3-flash",
			textProviders: ["relace"],
			visionProviders: ["wafer"],
			dailyCallLimit: 2,
			perMinute: 10,
			usage,
			clock: new FakeClock(),
			logger: silentLogger,
			sleep: async () => {},
		});
		const text = await client.complete("main", {
			maxTokens: 10,
			messages: [{ role: "user", content: "hola" }],
			tools: [{ type: "function", function: { name: "x", description: "x", parameters: {} } }],
		});
		expect(text.message.content).toBe("ok");
		expect(bodies[1]).toMatchObject({
			model: "z-ai/glm-5.3-flash",
			max_tokens: 1500,
			tool_choice: "auto",
			provider: { order: ["relace"], allow_fallbacks: false, zdr: true, data_collection: "deny" },
		});
		await client.complete("main", {
			maxTokens: 10,
			messages: [
				{
					role: "user",
					content: [
						{ type: "text", text: "mira" },
						{ type: "image_url", image_url: { url: "data:image/png;base64,AA" } },
					],
				},
			],
		});
		expect(bodies[2]).toMatchObject({ provider: { order: ["wafer"] } });
		expect(await client.budgetUsed()).toBe(1);
		await expect(client.complete("main", { maxTokens: 1, messages: [] })).rejects.toThrow(
			"límite diario",
		);
	});

	test("fails cleanly without a key or with empty answers", async () => {
		const base = {
			model: "m",
			textProviders: ["a"],
			visionProviders: ["b"],
			dailyCallLimit: 10,
			perMinute: 10,
			usage: { usageOn: async () => ({ calls: 0 }), countCall: async () => {} },
			clock: new FakeClock(),
			logger: silentLogger,
			sleep: async () => {},
		};
		const off = new LlmClient({ ...base, transport: null });
		expect(off.configured).toBe(false);
		await expect(off.complete("main", { maxTokens: 1, messages: [] })).rejects.toThrow(
			"sin configurar",
		);
		const empty = new LlmClient({ ...base, transport: async () => ({ choices: [] }) });
		await expect(empty.complete("main", { maxTokens: 1, messages: [] })).rejects.toThrow("vacío");
		expect(await empty.completeJson("cheap", "s", "u")).toBeNull();
		const broken = new LlmClient({
			...base,
			transport: async () => ({ choices: [{ message: { content: "{}" } }] }),
			usage: {
				usageOn: async () => ({ calls: 0 }),
				countCall: async () => {
					throw new Error("db caída");
				},
			},
		});
		expect(await broken.completeJson("cheap", "s", "u")).toEqual({});
	});
});

describe("pingou media", () => {
	test("classifies attachments", () => {
		expect(isAudio("voice-message.ogg", null)).toBe(true);
		expect(isAudio("x.bin", "audio/mpeg")).toBe(true);
		expect(isTextFile("main.py", null)).toBe(true);
		expect(isTextFile(".env", "text/plain")).toBe(false);
		expect(isTextFile("config.env.local", null)).toBe(false);
		expect(isTextFile("foto.png", "image/png")).toBe(false);
		expect(isPdf("doc.pdf", null)).toBe(true);
	});

	test("reads and trims text files", async () => {
		expect(await fileText("a.txt", new TextEncoder().encode("hola"))).toBe("hola");
		expect(await fileText("a.txt", new TextEncoder().encode("   "))).toBeNull();
		const long = await fileText("a.txt", new TextEncoder().encode("a".repeat(13_000)));
		expect(long).toContain("recortado");
		expect(await fileText("a.pdf", new TextEncoder().encode("no es pdf"))).toBeNull();
	});

	test("transcribes with Groq only when configured", async () => {
		const settings = { groqKey: undefined } as never;
		expect(
			await transcribe(
				{ settings, fetcher: fetch, logger: silentLogger },
				"a.ogg",
				new Uint8Array(2),
			),
		).toBeNull();
		const names: string[] = [];
		const ok = await transcribe(
			{
				settings: { groqKey: "k" } as never,
				fetcher: (async (_url: string, init?: RequestInit) => {
					const form = init?.body;
					if (!(form instanceof FormData)) throw new Error("sin formulario");
					const file = form.get("file") as File;
					names.push(file.name);
					return Response.json({ text: " hola " });
				}) as unknown as typeof fetch,
				logger: silentLogger,
			},
			"voice-message",
			new Uint8Array(2),
		);
		expect(ok).toBe("hola");
		expect(names[0]).toBe("voice-message.ogg");
		const failed = await transcribe(
			{
				settings: { groqKey: "k" } as never,
				fetcher: (async () => new Response("no", { status: 500 })) as unknown as typeof fetch,
				logger: silentLogger,
			},
			"a.mp3",
			new Uint8Array(2),
		);
		expect(failed).toBeNull();
	});
});

describe("pingou settings and links", () => {
	test("builds settings from the environment", () => {
		const env = parseEnv({
			BOT_TOKEN: "t",
			POSTGRES_URL: "postgres://db",
			AI_BOT_ALIASES: "Pinguinito, pi",
			GROQ_API_KEY: "g",
		});
		const settings = settingsFromEnv(env);
		expect(settings.aliases).toContain("pinguinito");
		expect(settings.aliases).not.toContain("pi");
		expect(settings.groqKey).toBe("g");
		expect(settings.modelName).toBe("GLM 5.3 Flash");
		expect(modelName("google/gemma-4-26b-a4b-it")).toBe("Gemma 4 26b A4b IT");
		expect(isLevel("medio")).toBe(true);
		expect(isLevel("extremo")).toBe(false);
	});

	test("only public http links are safe", () => {
		expect(isSafePublicUrl("https://github.com/a/b")).toBe(true);
		expect(isSafePublicUrl("ftp://x.com")).toBe(false);
		expect(isSafePublicUrl("http://user:pass@x.com")).toBe(false);
		expect(isSafePublicUrl("http://localhost:3000")).toBe(false);
		expect(isSafePublicUrl("http://app.internal")).toBe(false);
		expect(isSafePublicUrl("http://192.168.1.10")).toBe(false);
		expect(isSafePublicUrl("http://8.8.8.8")).toBe(true);
		expect(isSafePublicUrl("http://[::1]/")).toBe(false);
		expect(isSafePublicUrl("http://[2001:db8::1]/")).toBe(true);
		expect(isSafePublicUrl("no es url")).toBe(false);
	});
});
