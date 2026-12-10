import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import ScamAppealButton from "@/components/scamAppealButton";
import ScamAppealModal from "@/components/scamAppealModal";
import ScamAppealReview from "@/components/scamAppealReview";
import ScamSuspectButtons from "@/components/scamSuspectButtons";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { COLORS, closeCardJson, type RawComponent, scamSuspectCard } from "@/discord/cards";
import { CUSTOM_IDS } from "@/discord/customIds";
import { handleScamGuard } from "@/events/messageCreate/scamGuard";
import { ScamDomainService } from "@/services/scamDomainService";
import { ScamGuardService } from "@/services/scamGuardService";
import { cardJson, cardText } from "../helpers/cards";
import { componentContext, modalContext } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const SCAM = "discrodl.gifts";
const USER = "111111111111111111";
const GUILD = "777777777777777777";
const text = (body: unknown) => cardText(body as { components?: unknown[] });
const client = { me: { id: "bot", username: "pingou" } } as never;

function fakeMessage(content: string, overrides: Record<string, unknown> = {}) {
	let deleted = false;
	return {
		message: {
			id: "222222222222222222",
			guildId: GUILD,
			channelId: "333333333333333333",
			content,
			mentionEveryone: false,
			author: { id: USER, username: "victima", bot: false, avatarURL: () => undefined },
			member: { roles: { keys: [] } },
			delete: async () => {
				deleted = true;
			},
			...overrides,
		},
		wasDeleted: () => deleted,
	};
}

describe("scam domain list", () => {
	const ok = (body: unknown) => new Response(JSON.stringify(body));

	test("loads from the main list, falls back, and applies recent changes", async () => {
		let now = 1_000_000;
		const calls: string[] = [];
		const service = new ScamDomainService(
			silentLogger,
			(async (url: string) => {
				calls.push(url);
				if (url === CONFIG.SCAM_GUARD.LIST_URL) return new Response("", { status: 503 });
				if (url === CONFIG.SCAM_GUARD.FALLBACK_URL) return ok(["evil.com", "Scam.GIFT"]);
				return ok([
					{ type: "add", domains: ["new-scam.com"] },
					{ type: "delete", domains: ["evil.com"] },
				]);
			}) as unknown as typeof fetch,
			() => now,
		);
		expect(await service.load()).toBe(2);
		expect(service.has("a.b.evil.com")).toBe(true);
		expect(service.match("www.scam.gift")).toBe("scam.gift");
		now += 30 * 60_000;
		await service.refresh();
		expect(service.has("new-scam.com")).toBe(true);
		expect(service.has("evil.com")).toBe(false);
		expect(calls.at(-1)).toBe(`${CONFIG.SCAM_GUARD.RECENT_URL}/1860`);
		expect(service.size).toBe(2);
	});

	test("keeps the old list when every source fails", async () => {
		const service = new ScamDomainService(silentLogger, (async () => {
			throw new Error("down");
		}) as unknown as typeof fetch);
		service.setDomains(["evil.com"]);
		expect(await service.load()).toBe(0);
		await service.refresh();
		expect(service.has("evil.com")).toBe(true);
		service.start();
		service.stop();
	});
});

describe("scam guard", () => {
	let database: TestDatabase;
	let runtime: Runtime;
	let discord: FakeDiscord;

	beforeAll(async () => {
		database = await createTestDatabase();
		discord = new FakeDiscord();
		discord.guildNames.set(GUILD, "PyE");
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
		runtime.services.scamDomains.setDomains([SCAM, "slotum.space"]);
		setRuntime(runtime);
	});

	afterAll(async () => {
		resetRuntime();
		await database.close();
	});

	test("analyze: listed domains, bare domains and short links", async () => {
		const guard = runtime.services.scamGuard;
		expect(
			await guard.analyze({ content: `mira https://${SCAM}/nitro`, mentionsEveryone: false }),
		).toEqual({
			kind: "scam",
			domain: SCAM,
		});
		expect(
			await guard.analyze({ content: "entra a slotum.space ya", mentionsEveryone: false }),
		).toEqual({
			kind: "scam",
			domain: "slotum.space",
		});

		const redirects = new ScamGuardService(
			runtime.services.scamDomains,
			runtime.services.moderation,
			runtime.repos.moderation,
			runtime.repos.cooldowns,
			discord,
			silentLogger,
			(url) => !url.includes("127.0.0.1"),
			(async (url: string) => {
				if (url.includes("bit.ly"))
					return new Response(null, { status: 301, headers: { location: "https://t.co/x" } });
				if (url.includes("t.co"))
					return new Response(null, {
						status: 302,
						headers: { location: `https://${SCAM}/claim` },
					});
				return new Response("");
			}) as unknown as typeof fetch,
		);
		expect(
			await redirects.analyze({ content: "https://bit.ly/abc", mentionsEveryone: false }),
		).toEqual({
			kind: "scam",
			domain: SCAM,
			via: "bit.ly",
		});
		expect(await redirects.followRedirects("http://127.0.0.1/admin")).toEqual([]);
	});

	test("analyze: lookalikes, phrases with links and @everyone are only suspicious", async () => {
		const guard = runtime.services.scamGuard;
		const lookalike = await guard.analyze({
			content: "https://disc0rd-gift.xyz/x",
			mentionsEveryone: false,
		});
		expect(lookalike).toEqual({
			kind: "suspect",
			reasons: ["`disc0rd-gift.xyz` parece imitar a Discord"],
		});
		const phrase = await guard.analyze({
			content: "free nitro https://example.com",
			mentionsEveryone: true,
		});
		expect(phrase.kind === "suspect" && phrase.reasons).toEqual([
			"El mensaje ofrece Nitro gratis",
			"Menciona a @everyone con un enlace",
		]);
		expect(
			await guard.analyze({ content: "free nitro, sin enlace", mentionsEveryone: true }),
		).toEqual({ kind: "clean" });
		expect(
			await guard.analyze({ content: "lee https://discord.js.org/docs", mentionsEveryone: false }),
		).toEqual({ kind: "clean" });
	});

	test("a listed link is deleted, muted for 7 days, logged and DMed with an appeal button", async () => {
		const { message, wasDeleted } = fakeMessage(`gratis https://${SCAM}`);
		expect(await handleScamGuard(message as never, client)).toBe(true);
		expect(wasDeleted()).toBe(true);
		expect(discord.timeouts.at(-1)).toEqual({
			guildId: GUILD,
			userId: USER,
			durationMs: 7 * 86_400_000,
		});

		const [row] = await runtime.repos.moderation.findByTargetUser(USER, GUILD);
		expect(row).toMatchObject({
			type: "mute",
			moderatorId: "bot",
			reason: "Enlace de estafa",
			extra: SCAM,
		});
		const log = discord.messages.filter((m) => m.channelId === CONFIG.CHANNELS.MOD_LOG).at(-1);
		expect(text(log?.payload)).toContain(`Caso #${row?.id}`);

		const dm = discord.dms.at(-1);
		expect(text(dm?.payload)).toContain("Te silenciamos 7 días en PyE");
		expect(text(dm?.payload)).toContain("Cambia tu contraseña");
		expect(JSON.stringify(dm?.payload)).toContain(CUSTOM_IDS.scamAppeal(GUILD, row?.id ?? 0));
	});

	test("suspicious messages stay and the staff gets buttons to decide", async () => {
		const { message, wasDeleted } = fakeMessage("¿probaste https://gihtub.com/login?");
		expect(await handleScamGuard(message as never, client)).toBe(false);
		expect(wasDeleted()).toBe(false);
		const alert = discord.messages.filter((m) => m.channelId === CONFIG.CHANNELS.REPORTS).at(-1);
		expect(text(alert?.payload)).toContain("Mensaje sospechoso");
		expect(text(alert?.payload)).toContain("parece imitar a GitHub");
		expect(JSON.stringify(alert?.payload)).toContain("Borrar y silenciar");
	});

	test("someone the bot cannot mute: deleted, warned by DM and reported, without a case", async () => {
		const original = discord.timeoutMember.bind(discord);
		discord.timeoutMember = async () => {
			throw new Error("Missing Permissions");
		};
		const owner = "888888888888888888";
		const { message, wasDeleted } = fakeMessage(`https://${SCAM}`, {
			author: { id: owner, username: "dueño", bot: false, avatarURL: () => undefined },
		});
		expect(await handleScamGuard(message as never, client)).toBe(true);
		discord.timeoutMember = original;

		expect(wasDeleted()).toBe(true);
		expect(await runtime.repos.moderation.findByTargetUser(owner, GUILD)).toEqual([]);
		const report = discord.messages.filter((m) => m.channelId === CONFIG.CHANNELS.MOD_LOG).at(-1);
		expect(text(report?.payload)).toContain("Borré un enlace de estafa");
		expect(text(report?.payload)).toContain("No lo pude silenciar");
		const dm = discord.dms.at(-1);
		expect(dm?.userId).toBe(owner);
		expect(text(dm?.payload)).toContain("Borramos un enlace de estafa de tu cuenta");
		expect(JSON.stringify(dm?.payload)).not.toContain("scam-appeal");
	});

	test("a moderator the bot can mute is treated like anyone", async () => {
		const mod = "666666666666666666";
		const { message } = fakeMessage(`https://${SCAM}`, {
			author: { id: mod, username: "mod", bot: false, avatarURL: () => undefined },
			member: { roles: { keys: [CONFIG.ROLES.MODERATOR] } },
		});
		expect(await handleScamGuard(message as never, client)).toBe(true);
		expect(discord.timeouts.at(-1)).toMatchObject({ userId: mod, durationMs: 7 * 86_400_000 });
		expect(await runtime.repos.moderation.findByTargetUser(mod, GUILD)).toHaveLength(1);
	});

	test("staff channels, bots and messages without the intent are skipped", async () => {
		const inReports = fakeMessage(`https://${SCAM}`, { channelId: CONFIG.CHANNELS.REPORTS });
		expect(await handleScamGuard(inReports.message as never, client)).toBe(false);
		const bot = fakeMessage(`https://${SCAM}`);
		expect(
			await handleScamGuard(
				{ ...bot.message, author: { ...bot.message.author, bot: true } } as never,
				client,
			),
		).toBe(false);
		expect(await handleScamGuard(fakeMessage("").message as never, client)).toBe(false);

		const off = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "t", POSTGRES_URL: "postgres://t" }),
			database,
			discord,
			logger: silentLogger,
		});
		setRuntime(off);
		expect(await handleScamGuard(fakeMessage(`https://${SCAM}`).message as never, client)).toBe(
			false,
		);
		setRuntime(runtime);
	});

	test("appeal: the button opens a modal, the modal sends it to the staff once", async () => {
		const [row] = await runtime.repos.moderation.findByTargetUser(USER, GUILD);
		const caseId = row?.id ?? 0;

		let opened: { toJSON(): unknown } | null = null;
		const button = componentContext(CUSTOM_IDS.scamAppeal(GUILD, caseId), {
			modal: async (value: never) => (opened = value),
		});
		expect(new ScamAppealButton().filter(button.ctx)).toBe(true);
		await new ScamAppealButton().run(button.ctx);
		expect(JSON.stringify(opened?.toJSON())).toContain("¿Qué pasó?");

		const submit = () =>
			modalContext(
				CUSTOM_IDS.scamAppealModal(GUILD, caseId),
				{ razon: "Me robaron la cuenta, ya cambié la contraseña" },
				{ author: { id: USER, username: "victima" } },
			);
		const first = submit();
		await new ScamAppealModal().run(first.ctx);
		expect(text(first.calls.writes[0])).toContain("Enviamos tu apelación");
		const review = discord.messages.filter((m) => m.channelId === CONFIG.CHANNELS.REPORTS).at(-1);
		expect(text(review?.payload)).toContain(`Apelación · Caso #${caseId}`);
		expect(text(review?.payload)).toContain("> Me robaron la cuenta");

		const second = submit();
		await new ScamAppealModal().run(second.ctx);
		expect(text(second.calls.writes[0])).toContain("Ya apelaste este caso");

		const stranger = modalContext(
			CUSTOM_IDS.scamAppealModal(GUILD, caseId),
			{ razon: "no es mi caso pero apelo" },
			{ author: { id: "999999999999999999", username: "otro" } },
		);
		await new ScamAppealModal().run(stranger.ctx);
		expect(text(stranger.calls.writes[0])).toContain("No encontré ese caso");
	});

	test("appeal review: only staff, accepting lifts the mute and tells the user", async () => {
		const [row] = await runtime.repos.moderation.findByTargetUser(USER, GUILD);
		const caseId = row?.id ?? 0;
		const message = {
			components: [
				{
					toJSON: () => ({
						type: 17,
						components: [
							{ type: 10, content: "Apelación" },
							{ type: 1, components: [] },
						],
					}),
				},
			],
		};
		const outsider = componentContext(CUSTOM_IDS.scamAppealAccept(GUILD, caseId, USER), {
			member: { roles: { keys: [] } },
			message,
		});
		await new ScamAppealReview().run(outsider.ctx);
		expect(text(outsider.calls.writes[0])).toContain("Acceso denegado");

		const accept = componentContext(CUSTOM_IDS.scamAppealAccept(GUILD, caseId, USER), {
			message,
		});
		await new ScamAppealReview().run(accept.ctx);
		expect(discord.timeouts.at(-1)).toEqual({ guildId: GUILD, userId: USER, durationMs: null });
		expect(text(discord.dms.at(-1)?.payload)).toContain("Te quitamos el silencio");
		const updated = accept.calls.updates[0] as { components: RawComponent[] };
		expect(JSON.stringify(updated)).toContain("Silencio quitado por");
		expect(updated.components[0]?.components?.map((c) => c.type)).toEqual([10, 10]);

		const reject = componentContext(CUSTOM_IDS.scamAppealReject(GUILD, caseId, USER), {
			message,
		});
		await new ScamAppealReview().run(reject.ctx);
		expect(text(discord.dms.at(-1)?.payload)).toContain("Tu apelación fue rechazada");
	});

	test("suspect buttons: delete and mute, or ignore", async () => {
		const ids = ["333333333333333333", "444444444444444444", "555555555555555555"] as const;
		const message = {
			components: cardJson(
				scamSuspectCard({
					guildId: GUILD,
					channelId: ids[0],
					messageId: ids[1],
					userId: ids[2],
					userTag: "u",
					content: "x",
					reasons: ["r"],
				}),
			).map((c) => ({ toJSON: () => c })),
		};
		const remove = componentContext(CUSTOM_IDS.scamSuspectDelete(...ids), { message });
		await new ScamSuspectButtons().run(remove.ctx);
		expect(discord.timeouts.at(-1)).toMatchObject({ userId: ids[2], durationMs: 7 * 86_400_000 });
		expect(JSON.stringify(remove.calls.updates[0])).toContain("Borrado y silenciado por");

		const original = discord.timeoutMember.bind(discord);
		discord.timeoutMember = async () => {
			throw new Error("Missing Permissions");
		};
		const unmutable = componentContext(CUSTOM_IDS.scamSuspectDelete(...ids), { message });
		await new ScamSuspectButtons().run(unmutable.ctx);
		discord.timeoutMember = original;
		expect(JSON.stringify(unmutable.calls.updates[0])).toContain("no se pudo silenciar");

		const ignore = componentContext(CUSTOM_IDS.scamSuspectIgnore(...ids), { message });
		await new ScamSuspectButtons().run(ignore.ctx);
		expect(JSON.stringify(ignore.calls.updates[0])).toContain("Ignorado por");

		const outsider = componentContext(CUSTOM_IDS.scamSuspectIgnore(...ids), {
			message,
			member: { roles: { keys: [] } },
		});
		await new ScamSuspectButtons().run(outsider.ctx);
		expect(text(outsider.calls.writes[0])).toContain("Acceso denegado");
	});

	test("closeCardJson removes buttons and adds the decision", () => {
		const raw: RawComponent[] = [
			{
				type: 17,
				accent_color: 1,
				components: [
					{ type: 10, content: "hola" },
					{ type: 1, components: [] },
				],
			},
		];
		const closed = closeCardJson(raw, "Listo", COLORS.green);
		expect(closed[0]?.accent_color).toBe(COLORS.green);
		expect(closed[0]?.components?.map((c) => c.type)).toEqual([10, 10]);
		expect(closed[0]?.components?.at(-1)?.content).toBe("-# Listo");
	});
});
