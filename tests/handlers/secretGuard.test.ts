import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { handleSecretGuard } from "@/events/messageCreate/secretGuard";
import messageUpdate from "@/events/messageUpdate";
import { isTextAttachment, SecretGuardService } from "@/services/secretGuardService";
import { cardText } from "../helpers/cards";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";
import { fakeSecrets } from "../helpers/secrets";

const text = (body: unknown) => cardText(body as { components?: unknown[] });
const github = () => fakeSecrets["Token de GitHub"]?.() ?? "";
const discordToken = () => fakeSecrets["Token de bot de Discord"]?.() ?? "";

function fakeMessage(content: string, attachments: unknown[] = []) {
	let deleted = false;
	return {
		message: {
			id: "m1",
			guildId: "guild",
			channelId: "channel",
			content,
			attachments,
			author: { id: "leaker", username: "leaker", bot: false },
			delete: async () => {
				deleted = true;
			},
		},
		wasDeleted: () => deleted,
	};
}

describe("secret guard", () => {
	let database: TestDatabase;
	let runtime: Runtime;
	let discord: FakeDiscord;

	beforeAll(async () => {
		database = await createTestDatabase();
		discord = new FakeDiscord();
		runtime = createRuntime({
			env: parseEnv({
				NODE_ENV: "test",
				BOT_TOKEN: "t",
				POSTGRES_URL: "postgres://t",
				ENABLE_MESSAGE_CONTENT: "true",
			}),
			database,
			discord,
			clock: new FakeClock(new Date("2026-01-01T00:00:00Z")),
			logger: silentLogger,
		});
		setRuntime(runtime);
	});

	afterAll(async () => {
		resetRuntime();
		await database.close();
	});

	test("text attachments are scanned and the rest are skipped", () => {
		expect(isTextAttachment({ filename: ".env", size: 100 })).toBe(true);
		expect(isTextAttachment({ filename: "config.json", size: 100 })).toBe(true);
		expect(isTextAttachment({ filename: "notas", contentType: "text/plain", size: 100 })).toBe(
			true,
		);
		expect(isTextAttachment({ filename: "foto.png", contentType: "image/png", size: 100 })).toBe(
			false,
		);
		expect(isTextAttachment({ filename: "big.txt", size: 10_000_000 })).toBe(false);
	});

	test("scan reads text files and survives failed downloads", async () => {
		const token = discordToken();
		const service = new SecretGuardService(discord, silentLogger, (async (url: string) => {
			if (url.endsWith("broken")) throw new Error("network");
			if (url.endsWith("404")) return new Response("", { status: 404 });
			return new Response(`DISCORD_TOKEN=${token}\nPORT=4444`);
		}) as unknown as typeof fetch);
		const scan = await service.scan({
			content: "te paso mi archivo",
			attachments: [
				{ url: "https://cdn/a", filename: ".env", size: 50 },
				{ url: "https://cdn/broken", filename: "b.txt", size: 50 },
				{ url: "https://cdn/404", filename: "c.txt", size: 50 },
				{ url: "https://cdn/img", filename: "foto.png", contentType: "image/png", size: 50 },
			],
		});
		expect(scan.findings).toHaveLength(1);
		expect(scan.findings[0]).toMatchObject({ label: "Token de bot de Discord", source: ".env" });
	});

	test("deletes the message, DMs the author and logs it without the value", async () => {
		const token = github();
		const { message, wasDeleted } = fakeMessage(`mi token es \`${token}\` ayuda`);
		expect(await handleSecretGuard(message as never)).toBe(true);
		expect(wasDeleted()).toBe(true);

		const dm = discord.dms.at(-1);
		expect(dm?.userId).toBe("leaker");
		const dmText = text(dm?.payload);
		expect(dmText).toContain("Revoca tus claves ahora");
		expect(dmText).toContain("alguien pudo copiarlos antes");
		expect(dmText).toContain("solo si confías en esa persona");
		expect(dmText).toContain(`${token.slice(0, 4)}…${token.slice(-4)}`);
		expect(JSON.stringify(dm?.payload)).not.toContain(token);
		// Sin enlaces ni botones: no siempre se sabe de qué servicio es la clave
		expect(JSON.stringify(dm?.payload)).not.toContain('"type":2');
		expect(dmText).not.toContain("https://");

		const log = discord.messages
			.filter((entry) => entry.channelId === CONFIG.CHANNELS.MOD_LOG)
			.at(-1);
		expect(text(log?.payload)).toContain("Mensaje con claves borrado");
		expect(text(log?.payload)).toContain("por MD");
		expect(JSON.stringify(log?.payload)).not.toContain(token);
	});

	test("falls back to a channel notice when DMs are closed", async () => {
		const original = discord.sendDM.bind(discord);
		discord.sendDM = async () => {
			throw new Error("Cannot send messages to this user");
		};
		const { message } = fakeMessage(`DISCORD_TOKEN=${discordToken()}`);
		await handleSecretGuard(message as never);
		discord.sendDM = original;

		const notice = discord.messages.filter((entry) => entry.channelId === "channel").at(-1);
		expect(text(notice?.payload)).toContain("<@leaker>");
		expect(text(notice?.payload)).toContain("revoca las claves o tokens que pegaste");
		expect(notice?.payload.allowed_mentions).toEqual({ users: ["leaker"] });
		const log = discord.messages
			.filter((entry) => entry.channelId === CONFIG.CHANNELS.MOD_LOG)
			.at(-1);
		expect(text(log?.payload)).toContain("en el canal");
	});

	test("leaves normal messages, bots and DMs alone", async () => {
		const before = discord.dms.length;
		expect(await handleSecretGuard(fakeMessage("¿cómo instalo bun?").message as never)).toBe(false);
		const bot = fakeMessage(github()).message;
		expect(await handleSecretGuard({ ...bot, author: { ...bot.author, bot: true } } as never)).toBe(
			false,
		);
		expect(
			await handleSecretGuard({ ...fakeMessage(github()).message, guildId: undefined } as never),
		).toBe(false);
		expect(await handleSecretGuard(fakeMessage("").message as never)).toBe(false);
		expect(discord.dms.length).toBe(before);
	});

	test("an image attachment alone is not downloaded or flagged", async () => {
		const { message, wasDeleted } = fakeMessage("", [
			{ url: "https://cdn/foto.png", filename: "foto.png", contentType: "image/png", size: 10 },
		]);
		expect(await handleSecretGuard(message as never)).toBe(false);
		expect(wasDeleted()).toBe(false);
	});

	test("edited messages are checked too", async () => {
		const { message, wasDeleted } = fakeMessage(`ahora sí: ${github()}`);
		await messageUpdate.run([message, undefined] as never, {} as never, "" as never);
		expect(wasDeleted()).toBe(true);
	});

	test("stays off without the Message Content intent", async () => {
		const off = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "t", POSTGRES_URL: "postgres://t" }),
			database,
			discord,
			logger: silentLogger,
		});
		setRuntime(off);
		const { message, wasDeleted } = fakeMessage(github());
		expect(await handleSecretGuard(message as never)).toBe(false);
		expect(wasDeleted()).toBe(false);
		setRuntime(runtime);
	});
});
