import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
	DescribeCommand,
	ExcludeCommand,
	FactCommand,
	ForgetCommand,
	IgnoreCommand,
	LearnedCommand,
	LevelCommand,
	MuteCommand,
	ReflectCommand,
} from "@/commands/pingou";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import {
	authorName,
	buildIncoming,
	normalizeContent,
	previousMessages,
} from "@/discord/pingouMessages";
import { SeyfertPingouPort, splitMessage } from "@/discord/pingouPort";
import { handlePingou } from "@/events/messageCreate/pingou";
import messageDelete from "@/events/messageDelete";
import { handlePingouReaction } from "@/events/messageReactionAdd/pingou";
import threadCreate from "@/events/threadCreate";
import type { AssistantMessage } from "@/services/pingou/llm";
import { commandContext, FakeClient } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";
import { callTool, FakePort } from "../helpers/pingou";

const BOT = "bot";

function message(overrides: Record<string, unknown> = {}) {
	return {
		id: `m-${Math.random().toString(36).slice(2)}`,
		channelId: "chan",
		guildId: "guild",
		content: "hola",
		author: { id: "user-1", username: "ana_dev", globalName: "Ana", bot: false },
		member: { displayName: "ana" },
		mentions: { users: [] as unknown[] },
		attachments: [] as unknown[],
		createdTimestamp: Date.parse("2026-01-01T00:00:00Z"),
		...overrides,
	};
}

async function waitFor(check: () => boolean, tries = 200): Promise<void> {
	for (let i = 0; i < tries && !check(); i++) await Bun.sleep(5);
}

describe("pingou discord port", () => {
	function client() {
		const calls: Array<{ kind: string; args: unknown[] }> = [];
		const fake = {
			me: { id: BOT },
			cache: {
				emojis: {
					values: () => [
						{ id: "111", name: "KEKW", animated: false },
						{ id: "222", name: "party", animated: true },
						{ id: null, name: "roto" },
					],
				},
				channels: {
					values: async () => [
						{ id: "1", type: 0, name: "ayuda", topic: "dudas de código", position: 2 },
						{ id: "2", type: 15, name: "foro", position: 1 },
						{ id: "3", type: 2, name: "voz", position: 0 },
					],
				},
			},
			messages: {
				write: async (...args: unknown[]) => {
					calls.push({ kind: "write", args });
					return { id: `sent-${calls.length}` };
				},
				thread: async (...args: unknown[]) => {
					calls.push({ kind: "thread", args });
					return { id: "thread-1" };
				},
				list: async () => [
					{ content: "", embeds: [{ title: "Regla 1", description: "respeto" }] },
					{ content: "Bienvenidos", embeds: [] },
				],
			},
			reactions: {
				add: async (...args: unknown[]) => {
					calls.push({ kind: "react", args });
				},
			},
			channels: {
				typing: async () => {
					calls.push({ kind: "typing", args: [] });
				},
			},
			guilds: { fetch: async () => ({ id: "guild", rulesChannelId: "rules" }) },
		};
		return { calls, client: fake as never };
	}

	test("splits long messages on line breaks", () => {
		expect(splitMessage("a".repeat(4500))).toHaveLength(3);
		const lines = `${"x".repeat(1500)}\n${"y".repeat(1500)}`;
		expect(splitMessage(lines)[0]).toBe("x".repeat(1500));
	});

	test("sends with server emojis, replies and pings only on reminders", async () => {
		const { calls, client: c } = client();
		const port = new SeyfertPingouPort(c, true);
		port.rememberGuild("chan", "guild");
		port.rememberGuild("other", undefined);
		await port.send("chan", "jaja :KEKW: :party: :noexiste:", "reply-1");
		const body = calls[0]?.args[1] as Record<string, unknown>;
		expect(body["content"]).toBe("jaja <:KEKW:111> <a:party:222>");
		expect(body["message_reference"]).toMatchObject({ message_id: "reply-1" });
		expect(body["allowed_mentions"]).toMatchObject({ parse: [], users: [] });
		await port.send("chan", "te recuerdo algo", undefined, "user-9");
		const ping = calls[1]?.args[1] as Record<string, unknown>;
		expect(ping["content"]).toBe("<@user-9> te recuerdo algo");
		expect(ping["allowed_mentions"]).toMatchObject({ users: ["user-9"] });
		expect(port.listEmojis("chan")).toEqual(["KEKW", "party"]);
		expect(port.listEmojis("nada")).toEqual([]);
	});

	test("reacts with server emojis or a close fallback", async () => {
		const { calls, client: c } = client();
		const port = new SeyfertPingouPort(c, false);
		port.rememberGuild("chan", "guild");
		await port.react("chan", "m1", ":kekw:");
		await port.react("chan", "m1", ":kekleo:");
		await port.react("chan", "m1", ":raro:");
		await port.react("chan", "m1", "🔥");
		expect(calls.map((call) => call.args[2])).toEqual(["KEKW:111", "🤣", "👀", "🔥"]);
		await port.typing("chan");
		expect(calls.at(-1)?.kind).toBe("typing");
	});

	test("sends files, threads and polls", async () => {
		const { calls, client: c } = client();
		const port = new SeyfertPingouPort(c, true);
		port.rememberGuild("chan", "guild");
		await port.sendFile("chan", "main.py", "print(1)", "ahí va");
		await port.sendFile("chan", "main.py", "print(1)");
		const fileBody = (calls[0]?.args[1] ?? {}) as Record<string, unknown>;
		expect(fileBody["files"]).toHaveLength(1);
		await port.createThread("chan", "m1", "Ayuda", "cuéntame");
		expect(calls.find((call) => call.kind === "thread")?.args).toEqual([
			"chan",
			"m1",
			{ name: "Ayuda", auto_archive_duration: 1440 },
		]);
		expect(calls.at(-1)?.args[0]).toBe("thread-1");
		await port.createPoll("chan", "¿tabs?", ["sí", "no"], 24);
		const pollBody = (calls.at(-1)?.args[1] ?? {}) as Record<string, unknown>;
		expect(pollBody["poll"]).toBeDefined();
	});

	test("describes the server channels and rules", async () => {
		const { client: c } = client();
		const port = new SeyfertPingouPort(c, true);
		expect(await port.serverInfo("chan")).toBe("No estoy en un server");
		port.rememberGuild("chan", "guild");
		const info = await port.serverInfo("chan");
		expect(info).toContain("#foro\n#ayuda: dudas de código");
		expect(info).not.toContain("#voz");
		expect(info).toContain("Bienvenidos\nRegla 1 respeto");
		const broken = new SeyfertPingouPort(
			{ ...(c as object), guilds: { fetch: async () => ({ id: "guild" }) } } as never,
			true,
		);
		broken.rememberGuild("chan", "guild");
		expect(await broken.serverInfo("chan")).toContain("No pude leer el canal de reglas");
	});
});

describe("pingou discord messages", () => {
	const deps = {
		fetcher: (async (url: string) => {
			if (url.includes("broken")) throw new Error("caído");
			if (url.includes("image")) return new Response(new Uint8Array([1, 2, 3]));
			if (url.includes("audio")) return new Response(new Uint8Array([4, 5]));
			return new Response("print('hola')");
		}) as unknown as typeof fetch,
		transcribe: async () => "texto del audio",
	};

	test("normalizes mentions, emojis and names", () => {
		const m = message({
			content:
				"<@bot> mira <@123456789012345678> en <#123456789012345679> <@&123456789012345670> <:KEKW:123456789012345671>",
			mentions: { users: [{ id: "123456789012345678", displayName: "leo" }] },
		});
		expect(normalizeContent(m as never, BOT)).toBe("@Pingou mira @leo en #canal @rol :KEKW:");
		expect(authorName(m as never)).toBe("ana");
		expect(authorName(message({ member: undefined }) as never)).toBe("Ana");
		expect(
			authorName(message({ member: undefined, author: { id: "u", username: "solo" } }) as never),
		).toBe("solo");
	});

	test("builds the incoming message with attachments", async () => {
		const m = message({
			content: "<@bot> qué es esto",
			mentions: { users: [{ id: BOT }, { id: "other", username: "leo", bot: false }] },
			messageReference: { messageId: "prev" },
			attachments: [
				{ url: "https://cdn/image.png", filename: "a.png", contentType: "image/png", size: 10 },
				{ url: "https://cdn/file.py", filename: "main.py", contentType: "text/x-python", size: 10 },
				{
					url: "https://cdn/audio.ogg",
					filename: "voice-message.ogg",
					contentType: "audio/ogg",
					size: 10,
				},
				{
					url: "https://cdn/broken.txt",
					filename: "roto.txt",
					contentType: "text/plain",
					size: 10,
				},
			],
		});
		const result = await buildIncoming(
			m as never,
			new FakeClient({ thread: false }).asClient(),
			deps,
		);
		expect(result?.mentionsBot).toBe(true);
		expect(result?.mentionsOthers).toBe(true);
		expect(result?.replyToId).toBe("prev");
		expect(result?.images?.[0]).toStartWith("data:image/png;base64,");
		expect(result?.files?.[0]).toEqual({ name: "main.py", text: "print('hola')" });
		expect(result?.content).toContain("[mensaje de voz] texto del audio");
		expect(result?.content).toContain("[adjuntó: a.png, main.py, roto.txt]");
		expect(result?.thread).toBeUndefined();
	});

	test("mentioning another person, a bot or a role is talking to them", async () => {
		const client = new FakeClient({ thread: false }).asClient();
		const build = (mentions: Record<string, unknown>) =>
			buildIncoming(message({ content: "oye como vas?", mentions }) as never, client, deps);
		expect(
			(await build({ users: [{ id: "otro-bot", username: "otro_bot", bot: true }] }))
				?.mentionsOthers,
		).toBe(true);
		expect((await build({ users: [], roles: ["123456789012345678"] }))?.mentionsOthers).toBe(true);
		expect((await build({ users: [{ id: BOT }] }))?.mentionsOthers).toBe(false);
		expect((await build({ users: [] }))?.mentionsOthers).toBe(false);
	});

	test("detects forum posts and empty messages", async () => {
		const forum = await buildIncoming(
			message({ content: "duda" }) as never,
			new FakeClient({ thread: true, forum: true, threadName: "post" }).asClient(),
			deps,
		);
		expect(forum?.channelName).toBe("post");
		expect(forum?.thread?.ownerId).toBe("owner");
		const dm = await buildIncoming(
			message({ guildId: undefined }) as never,
			new FakeClient().asClient(),
			deps,
		);
		expect(dm?.isDM).toBe(true);
		expect(dm?.channelName).toBe("DM");
		expect(
			await buildIncoming(message({ content: "" }) as never, new FakeClient().asClient(), deps),
		).toBeNull();
	});

	test("loads previous messages of a thread", async () => {
		const client = new FakeClient({ thread: true, forum: true });
		const older = [
			message({
				id: "o1",
				content: "respuesta",
				author: { id: BOT, username: "pingou", bot: true },
			}),
			message({ id: "o2", content: "", attachments: [{ filename: "a.png" }] }),
			message({ id: "o3", content: "spam", author: { id: "x", username: "otro-bot", bot: true } }),
			message({ id: "o4", content: "" }),
		];
		(client.messages as { list: unknown }).list = async () => [...older].reverse();
		(client.messages as { fetch: unknown }).fetch = async () =>
			message({ id: "message", content: "la pregunta" });
		const result = await previousMessages(message({ id: "now" }) as never, client.asClient());
		expect(result.map((r) => r.id)).toEqual(["message", "o1", "o2"]);
		expect(result[1]?.authorId).toBe("bot");
		expect(result[2]?.content).toBe("[adjuntó: a.png]");
	});
});

describe("pingou events and commands", () => {
	let database: TestDatabase;
	let runtime: Runtime;
	let port: FakePort;
	const replies: AssistantMessage[] = [];

	beforeAll(async () => {
		database = await createTestDatabase();
		runtime = createRuntime({
			env: parseEnv({
				NODE_ENV: "test",
				BOT_TOKEN: "token",
				POSTGRES_URL: "postgres://test",
				AI_API_KEY: "test-key",
				AI_AWAY_BREAKS: "0",
			}),
			database,
			discord: new FakeDiscord(),
			clock: new FakeClock(new Date("2026-03-10T20:00:00.000Z")),
			logger: silentLogger,
			sleep: async () => {},
			fetcher: (async (url: string, init?: RequestInit) => {
				if (!url.includes("/chat/completions")) return new Response("no", { status: 404 });
				const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
				if (body["response_format"]) {
					return Response.json({ choices: [{ message: { content: '{"para": "le_habla"}' } }] });
				}
				const next = replies.shift() ?? callTool("quedarse_callado", {});
				return Response.json({ choices: [{ message: next }] });
			}) as unknown as typeof fetch,
		});
		setRuntime(runtime);
		port = new FakePort(true);
		runtime.pingou.start(port);
	});

	afterAll(async () => {
		runtime.pingou.stop();
		resetRuntime();
		await database.close();
	});

	test("messages reach the AI and mentions skip the thanks handler", async () => {
		replies.push(callTool("enviar_mensaje", { texto: "aquí estoy" }));
		const client = new FakeClient({ thread: false });
		const mentioned = await handlePingou(
			message({ content: "<@bot> hola", mentions: { users: [{ id: "bot" }] } }) as never,
			client.asClient(),
		);
		expect(mentioned).toBe(true);
		await waitFor(() => port.sent.length > 0);
		expect(port.sent.at(-1)?.text).toBe("aquí estoy");
		expect(await handlePingou(message({ content: "charla" }) as never, client.asClient())).toBe(
			false,
		);
	});

	test("does not even download attachments of someone who asked to be ignored", async () => {
		await runtime.pingou.ignoreUser("user-ig", true);
		const client = new FakeClient({ thread: false });
		let listed = 0;
		(client.messages as { list: unknown }).list = async () => {
			listed++;
			return [];
		};
		const ignored = message({
			id: "ig-1",
			channelId: "ig-chan",
			content: "charla",
			author: { id: "user-ig", username: "ig" },
		});
		expect(await handlePingou(ignored as never, client.asClient())).toBe(false);
		await Bun.sleep(50);
		expect(listed).toBe(0);
		expect(await runtime.repos.pingou.getMessage("ig-1")).toBeNull();
	});

	test("a new forum post gets the welcome and an answer from Pingou", async () => {
		replies.push(callTool("enviar_mensaje", { texto: "Revisa que el puerto no esté en uso." }));
		const client = new FakeClient();
		const forum = {
			id: "parent",
			name: "ayuda",
			parentId: CONFIG.CATEGORIES.FORUMS,
			isThread: () => false,
			isForum: () => true,
		};
		const post = {
			id: "post-9",
			name: "express no arranca",
			parentId: "parent",
			ownerId: "user-1",
			isThread: () => true,
			isForum: () => false,
		};
		client.channels.fetch = (async (id: string) => (id === "parent" ? forum : post)) as never;
		(client.messages as { fetch: unknown }).fetch = async () =>
			message({ id: "post-9", channelId: "post-9", content: "me sale EADDRINUSE" });
		const sentBefore = port.sent.length;
		await (threadCreate.run as (...args: unknown[]) => Promise<void>)(
			{
				id: "post-9",
				parentId: "parent",
				name: "express no arranca",
				ownerId: "user-1",
				guildId: "guild",
				newlyCreated: true,
			},
			client.asClient(),
			"",
		);
		expect(JSON.stringify(client.calls.messages)).toContain("Alguien ya te atenderá");
		await waitFor(() => port.sent.length > sentBefore);
		expect(port.sent.at(-1)?.text).toBe("Revisa que el puerto no esté en uso.");
	});

	test("a forum post from someone who asked to be ignored only gets the welcome", async () => {
		await runtime.pingou.ignoreUser("user-ig", true);
		const client = new FakeClient();
		const forum = {
			id: "parent",
			name: "ayuda",
			parentId: CONFIG.CATEGORIES.FORUMS,
			isThread: () => false,
			isForum: () => true,
		};
		client.channels.fetch = (async () => forum) as never;
		(client.messages as { fetch: unknown }).fetch = async () =>
			message({ id: "post-ig", channelId: "post-ig", author: { id: "user-ig", username: "ig" } });
		const sentBefore = port.sent.length;
		await (threadCreate.run as (...args: unknown[]) => Promise<void>)(
			{
				id: "post-ig",
				parentId: "parent",
				name: "ayuda con git",
				ownerId: "user-ig",
				guildId: "guild",
				newlyCreated: true,
			},
			client.asClient(),
			"",
		);
		await Bun.sleep(50);
		expect(JSON.stringify(client.calls.messages)).toContain("Alguien ya te atenderá");
		expect(port.sent).toHaveLength(sentBefore);
		expect(await runtime.repos.pingou.getMessage("post-ig")).toBeNull();
	});

	test("reactions are recorded and deleted messages forgotten", async () => {
		const sent = port.sent.at(-1);
		await handlePingouReaction(
			{
				messageId: sent?.id ?? "",
				channelId: "chan",
				userId: "user-2",
				emoji: { name: "KEKW", id: "1" },
			},
			true,
		);
		await handlePingouReaction(
			{ messageId: sent?.id ?? "", channelId: "chan", userId: "user-2", emoji: { name: "🔥" } },
			true,
		);
		await handlePingouReaction(
			{ messageId: sent?.id ?? "", channelId: "chan", userId: "user-2", emoji: { name: "🔥" } },
			false,
		);
		await handlePingouReaction(
			{
				messageId: "x",
				channelId: "chan",
				userId: "bot-2",
				emoji: { name: "🔥" },
				member: { user: { bot: true } },
			},
			true,
		);
		await handlePingouReaction({ messageId: "x", channelId: "chan", userId: "u", emoji: {} }, true);
		expect(await runtime.repos.pingou.reactionEmojis([sent?.id ?? ""])).toEqual([":KEKW:"]);

		const client = new FakeClient({ thread: false });
		await messageDelete.run(
			{ id: sent?.id ?? "", channelId: "chan" } as never,
			client.asClient(),
			"" as never,
		);
		expect(await runtime.repos.pingou.getMessage(sent?.id ?? "")).toBeNull();
	});

	test("subcommands work for staff and protect admin actions", async () => {
		const staff = (options: Record<string, unknown> = {}) =>
			commandContext(options, { channelId: "cmd-chan", author: { id: "user-1" } });
		const member = (options: Record<string, unknown> = {}) =>
			commandContext(options, {
				channelId: "cmd-chan",
				author: { id: "user-1" },
				member: { roles: { keys: [] } },
			});
		const text = (calls: { writes: Array<Record<string, unknown>> }) =>
			String(calls.writes.at(-1)?.["content"]);

		let run = staff({ valor: "medio" });
		await new LevelCommand().run(run.ctx as never);
		expect(text(run.calls)).toContain("Nivel medio");
		run = staff({ valor: "raro" });
		await new LevelCommand().run(run.ctx as never);
		expect(text(run.calls)).toContain("no existe");
		run = staff({ descripcion: "ayuda técnica" });
		await new DescribeCommand().run(run.ctx as never);
		expect(text(run.calls)).toContain("ayuda técnica");
		run = staff({ activo: true });
		await new ExcludeCommand().run(run.ctx as never);
		expect(text(run.calls)).toContain("No me meto");
		run = staff({ texto: "el server tiene 10 años" });
		await new FactCommand().run(run.ctx as never);
		expect(text(run.calls)).toContain("Dato guardado");
		run = staff({ minutos: 5000 });
		await new MuteCommand().run(run.ctx as never);
		expect(text(run.calls)).toBe("ok, me callo 720 min");
		run = member({});
		await new MuteCommand().run(run.ctx as never);
		expect(text(run.calls)).toBe("ok, me callo 60 min");
		run = staff();
		await new LearnedCommand().run(run.ctx as never);
		expect(text(run.calls)).toContain("nivel medio");
		run = staff({ que: "canal" });
		await new ForgetCommand().run(run.ctx as never);
		expect(text(run.calls)).toContain("este canal");
		run = member({ que: "yo" });
		await new ForgetCommand().run(run.ctx as never);
		expect(text(run.calls)).toContain("mensaje(s) tuyos");
		run = member({ activo: true });
		await new IgnoreCommand().run(run.ctx as never);
		expect(text(run.calls)).toContain("no me meto");

		for (const [Command, options] of [
			[LevelCommand, { valor: "alto" }],
			[DescribeCommand, { descripcion: "x" }],
			[ExcludeCommand, { activo: false }],
			[FactCommand, { texto: "x" }],
			[ForgetCommand, { que: "todo" }],
			[ReflectCommand, {}],
		] as const) {
			run = member(options);
			await new Command().run(run.ctx as never);
			expect(text(run.calls)).toContain("solo lo pueden hacer");
		}

		run = staff();
		await new ReflectCommand().run(run.ctx as never);
		expect(run.calls.defers).toEqual([true]);
		expect(String(run.calls.edits.at(-1)?.["content"])).toContain("Todavía no tengo");
		expect(CONFIG.ROLES.ADMIN).toBeTruthy();
	});

	test("commands say when the AI is off", async () => {
		const offDatabase = await createTestDatabase();
		const off = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "token", POSTGRES_URL: "postgres://test" }),
			database: offDatabase,
			discord: new FakeDiscord(),
			logger: silentLogger,
		});
		setRuntime(off);
		for (const Command of [
			LearnedCommand,
			MuteCommand,
			LevelCommand,
			DescribeCommand,
			ExcludeCommand,
			FactCommand,
			ReflectCommand,
		]) {
			const run = commandContext({});
			await new Command().run(run.ctx as never);
			expect(String(run.calls.writes.at(-1)?.["content"])).toContain("no está configurada");
		}
		expect(await handlePingou(message() as never, new FakeClient().asClient())).toBe(false);
		await handlePingouReaction(
			{ messageId: "x", channelId: "c", userId: "u", emoji: { name: "🔥" } },
			true,
		);
		setRuntime(runtime);
		await offDatabase.close();
	});
});
