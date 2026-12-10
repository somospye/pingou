import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import AddRepCommand from "@/commands/reputation/addRep";
import RemoveRepCommand from "@/commands/reputation/removeRep";
import RepButtons from "@/components/repButtons";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { CUSTOM_IDS } from "@/discord/customIds";
import { cardText } from "../helpers/cards";
import { commandContext, componentContext, FakeClient } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const CREATOR = "111111111111111111";
const STRANGER = "222222222222222222";
const POST = "333333333333333333";
const OTHER_POST = "444444444444444444";

const member = (...roles: string[]) => ({ roles: { keys: roles } });
const user = (id: string) => ({
	id,
	username: `user-${id}`,
	bot: false,
	avatarURL: () => undefined,
});
const text = (body: unknown) => cardText(body as { components?: unknown[] });

describe("add-rep rules", () => {
	let database: TestDatabase;
	let runtime: Runtime;
	let discord: FakeDiscord;

	beforeAll(async () => {
		database = await createTestDatabase();
		discord = new FakeDiscord();
		runtime = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "t", POSTGRES_URL: "postgres://t" }),
			database,
			discord,
			clock: new FakeClock(new Date("2026-01-01T00:00:00Z")),
			logger: silentLogger,
		});
		setRuntime(runtime);
		discord.channels.set(POST, {
			id: POST,
			name: "reto",
			parentId: CONFIG.CHANNELS.CHALLENGES,
			ownerId: CREATOR,
			isThread: true,
			isForum: false,
		});
		discord.channels.set(OTHER_POST, {
			id: OTHER_POST,
			name: "reto ajeno",
			parentId: CONFIG.CHANNELS.CHALLENGES,
			ownerId: STRANGER,
			isThread: true,
			isForum: false,
		});
	});

	afterAll(async () => {
		resetRuntime();
		await database.close();
	});

	async function addRep(options: {
		target: string;
		amount?: number;
		roles: string[];
		channelId?: string;
		authorId?: string;
	}) {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{ usuario: user(options.target), cantidad: options.amount ?? 1 },
			{
				client: client.asClient(),
				member: member(...options.roles),
				channelId: options.channelId ?? "channel",
				author: { id: options.authorId ?? CREATOR, username: "author", avatarURL: () => undefined },
			},
			client,
		);
		await new AddRepCommand().run(ctx as never);
		return text(calls.writes[0]);
	}

	test("a creator outside the forum is sent to the challenges forum", async () => {
		expect(await addRep({ target: "500", roles: [CONFIG.ROLES.CHALLENGE_CREATOR] })).toContain(
			"Úsalo dentro de una publicación de retos",
		);
	});

	test("a creator cannot give rep in someone else's post", async () => {
		expect(
			await addRep({
				target: "500",
				roles: [CONFIG.ROLES.CHALLENGE_CREATOR],
				channelId: OTHER_POST,
			}),
		).toContain("Esta publicación no es tuya");
	});

	test("a creator gives up to the max in their own post and the uses are counted", async () => {
		const roles = [CONFIG.ROLES.CHALLENGE_CREATOR];
		expect(
			await addRep({
				target: "501",
				roles,
				channelId: POST,
				amount: CONFIG.CHALLENGES.MAX_POINTS + 1,
			}),
		).toContain("Demasiados puntos");
		const ok = await addRep({ target: "501", roles, channelId: POST, amount: 3 });
		expect(ok).toContain("Usos en esta publicación: **1/");
		expect(await runtime.repos.reputation.getReputation("501")).toBe(3);
		const [log] = discord.messages
			.filter((entry) => entry.channelId === CONFIG.CHANNELS.REP_LOG)
			.slice(-1);
		expect(text(log?.payload)).toContain("Participante");
	});

	test("staff give one point at a time with a per-person daily cap", async () => {
		const roles = [CONFIG.ROLES.MODERATOR];
		expect(await addRep({ target: "502", roles, amount: 2 })).toContain("Solo los admins");
		for (let i = 0; i < CONFIG.REP_LIMITS.STAFF_PER_RECEIVER_PER_DAY; i++) {
			await addRep({ target: "502", roles, authorId: "staff-1" });
		}
		expect(await addRep({ target: "502", roles, authorId: "staff-1" })).toContain(
			"Ya le diste mucha rep",
		);
	});

	test("admins give large amounts, saved as admin rep", async () => {
		await addRep({ target: "503", roles: [CONFIG.ROLES.ADMIN], amount: 300, authorId: "admin-1" });
		expect(await runtime.repos.reputation.getReputation("503")).toBe(300);
		const [history] = await runtime.repos.reputation.findHistory("503", 1);
		expect(history?.reason).toBe("admin");
	});

	test("remove-rep logs the removal and stops at zero", async () => {
		const client = new FakeClient();
		const { ctx } = commandContext(
			{ usuario: user("504"), cantidad: 50 },
			{ client: client.asClient(), member: member(CONFIG.ROLES.ADMIN) },
			client,
		);
		await new RemoveRepCommand().run(ctx as never);
		expect(await runtime.repos.reputation.getReputation("504")).toBe(0);
		const [log] = discord.messages
			.filter((entry) => entry.channelId === CONFIG.CHANNELS.REP_LOG)
			.slice(-1);
		expect(text(log?.payload)).toContain("50 puntos de reputación quitados");
	});

	test("rep buttons block self approval and report the receiver cap", async () => {
		await runtime.repos.reputation.createPending({
			id: "self-0",
			giverId: "thanker",
			receiverId: "mod",
			originalMessageId: "m",
			originalChannelId: "c",
		});
		const self = componentContext(CUSTOM_IDS.repApprove(0), {
			message: { id: "self", embeds: [], edit: async () => {}, delete: async () => {} },
			author: { id: "mod", username: "mod" },
			member: member(CONFIG.ROLES.MODERATOR),
		});
		await new RepButtons().run(self.ctx);
		expect(text(self.calls.writes[0])).toContain("No puedes aprobarte rep");

		await runtime.repos.reputation.addReputation(
			"full",
			"c",
			CONFIG.REP_LIMITS.RECEIVER_PER_DAY,
			"reto",
		);
		await runtime.repos.reputation.createPending({
			id: "cap-0",
			giverId: "thanker",
			receiverId: "full",
			originalMessageId: "m",
			originalChannelId: "c",
		});
		const capped = componentContext(CUSTOM_IDS.repApprove(0), {
			message: { id: "cap", embeds: [], edit: async () => {}, delete: async () => {} },
			member: member(CONFIG.ROLES.MODERATOR),
		});
		await new RepButtons().run(capped.ctx);
		expect(text(capped.calls.followups[0])).toContain("Llegó al tope diario");
		expect(await runtime.repos.reputation.findPendingById("cap-0")).not.toBeNull();
	});
});
