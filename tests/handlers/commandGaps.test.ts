import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import AddCensorWordCommand from "@/commands/censor/addcensorword";
import DelInvitesCommand from "@/commands/invites/delinvites";
import InvitesCommand from "@/commands/invites/invites";
import JobCommand from "@/commands/jobs/job";
import BanCommand from "@/commands/moderation/ban";
import KickCommand from "@/commands/moderation/kick";
import MuteCommand from "@/commands/moderation/mute";
import RestrictCommand from "@/commands/moderation/restrict";
import MovePostCommand from "@/commands/moverpost";
import RemoveRepCommand from "@/commands/reputation/removeRep";
import StatsCommand from "@/commands/reputation/stats";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { commandContext, FakeClient } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const TARGET = "123456789012345678";
const OTHER = "987654321098765432";

function user(id = TARGET, bot = false) {
	return { id, username: `user-${id}`, bot, avatarURL: () => undefined };
}

function threadClient(options: { ownerId?: string; roles?: string[]; forum?: boolean } = {}) {
	const client = new FakeClient({ thread: true });
	client.channels.fetch = async (id: string) => {
		if (id === "parent") {
			return {
				id,
				name: "foro",
				parentId: CONFIG.CATEGORIES.FORUMS,
				isThread: () => false,
				isForum: () => options.forum ?? true,
			};
		}
		return {
			id,
			name: "un post",
			parentId: "parent",
			ownerId: options.ownerId ?? OTHER,
			isThread: () => true,
			isForum: () => false,
		};
	};
	return client;
}

describe("command gaps", () => {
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
				FEATURE_CENSOR: "true",
			}),
			database,
			discord,
			clock: new FakeClock(new Date("2026-01-01T00:00:00Z")),
			logger: silentLogger,
		});
		setRuntime(runtime);
		for (const id of [TARGET, OTHER]) {
			discord.members.set(`guild:${id}`, {
				id,
				username: `user-${id}`,
				displayName: `user-${id}`,
				roles: [],
			});
		}
	});

	afterAll(async () => {
		resetRuntime();
		await database.close();
	});

	test("addcensorword adds and then reports a duplicate", async () => {
		const client = new FakeClient();
		const first = commandContext({ palabra: "palabra" }, { client: client.asClient() }, client);
		await new AddCensorWordCommand().run(first.ctx as never);
		expect(JSON.stringify(first.calls.writes[0])).toContain("agregada");

		const second = commandContext({ palabra: "palabra" }, { client: client.asClient() }, client);
		await new AddCensorWordCommand().run(second.ctx as never);
		expect(JSON.stringify(second.calls.writes[0])).toContain("ya está");
	});

	test("kick succeeds and logs the case", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{ usuario: user(), razon: "spam" },
			{ client: client.asClient() },
			client,
		);
		await new KickCommand().run(ctx as never);
		expect(client.calls.kick).toHaveLength(1);
		expect(calls.edits.length).toBe(1);
		expect(discord.messages.some((entry) => entry.channelId === CONFIG.CHANNELS.MOD_LOG)).toBe(
			true,
		);
	});

	test("kick reports a permission failure", async () => {
		const client = new FakeClient();
		client.members.kick = async () => {
			throw new Error("forbidden");
		};
		const { ctx, calls } = commandContext(
			{ usuario: user(), razon: "spam" },
			{ client: client.asClient() },
			client,
		);
		await new KickCommand().run(ctx as never);
		expect(JSON.stringify(calls.edits[0])).toContain("No se pudo expulsar");
	});

	test("ban reports a permission failure", async () => {
		const client = new FakeClient();
		client.members.ban = async () => {
			throw new Error("forbidden");
		};
		const { ctx, calls } = commandContext(
			{ usuario: user(), razon: "spam" },
			{ client: client.asClient() },
			client,
		);
		await new BanCommand().run(ctx as never);
		expect(JSON.stringify(calls.edits[0])).toContain("No se pudo banear");
	});

	test("mute rejects a chat timeout over 28 days", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{ usuario: user(), tipo: "chat", duracion: "30d", razon: "spam" },
			{ client: client.asClient() },
			client,
		);
		await new MuteCommand().run(ctx as never);
		expect(JSON.stringify(calls.writes[0])).toContain("28 días");
		expect(client.calls.timeout).toHaveLength(0);
	});

	test("mute reports missing permissions", async () => {
		const client = new FakeClient();
		client.members.timeout = async () => {
			throw new Error("forbidden");
		};
		const { ctx, calls } = commandContext(
			{ usuario: user(), tipo: "chat", duracion: "1h", razon: "spam" },
			{ client: client.asClient() },
			client,
		);
		await new MuteCommand().run(ctx as never);
		expect(JSON.stringify(calls.edits[0])).toContain("Faltan permisos");
	});

	test("restrict rejects a malformed duration", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{ usuario: user(), tipo: "VOZ", duracion: "nope", razon: "spam" },
			{ client: client.asClient() },
			client,
		);
		await new RestrictCommand().run(ctx as never);
		expect(JSON.stringify(calls.writes[0])).toContain("Formato Inválido");
	});

	test("restrict reports missing permissions", async () => {
		const client = new FakeClient();
		client.members.addRole = async () => {
			throw new Error("forbidden");
		};
		const { ctx, calls } = commandContext(
			{ usuario: user(), tipo: "FOROS", duracion: "1h", razon: "spam" },
			{ client: client.asClient() },
			client,
		);
		await new RestrictCommand().run(ctx as never);
		expect(JSON.stringify(calls.edits[0])).toContain("Faltan permisos");
	});

	test("invites rejects bots", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{ usuario: user(TARGET, true) },
			{ client: client.asClient() },
			client,
		);
		await new InvitesCommand().run(ctx as never);
		expect(calls.writes.length).toBe(1);
	});

	test("delinvites tolerates a failing list", async () => {
		const client = new FakeClient();
		client.invites.guilds.list = async () => {
			throw new Error("down");
		};
		client.guilds.fetch = async () => {
			throw new Error("down");
		};
		const { ctx, calls } = commandContext({}, { client: client.asClient() }, client);
		await new DelInvitesCommand().run(ctx as never);
		expect(calls.edits.length).toBe(1);
	});

	test("job blocks users with the jobs restriction role", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{},
			{
				client: client.asClient(),
				member: { roles: { keys: [CONFIG.RESTRICTIONS.EMPLEOS] } },
			},
			client,
		);
		await new JobCommand().run(ctx as never);
		expect(JSON.stringify(calls.edits[0])).toContain("restringido");
	});

	test("moverpost denies untrusted members", async () => {
		const client = threadClient({ ownerId: OTHER });
		const { ctx, calls } = commandContext(
			{ foro: { id: "forum2" }, motivo: "mejor foro" },
			{
				client: client.asClient(),
				author: { id: "mod", username: "mod" },
				member: { roles: { keys: [] } },
			},
			client,
		);
		await new MovePostCommand().run(ctx as never);
		expect(JSON.stringify(calls.writes[0])).toContain("Acceso denegado");
	});

	test("moverpost rejects a second vote for the same thread", async () => {
		await runtime.services.movePost.createPending({
			threadId: "channel",
			targetForumId: "forum2",
			reason: "mejor foro",
			initiatorId: "someone",
		});
		const client = threadClient({ ownerId: OTHER });
		const { ctx, calls } = commandContext(
			{ foro: { id: "forum3" }, motivo: "otra vez" },
			{
				client: client.asClient(),
				author: { id: "mod", username: "mod" },
				member: { roles: { keys: [CONFIG.ROLES.ADMIN] } },
			},
			client,
		);
		await new MovePostCommand().run(ctx as never);
		expect(JSON.stringify(calls.writes[0])).toContain("Votación en curso");
		await runtime.services.movePost.deletePending("channel");
	});

	test("moverpost reports a failed move for the owner", async () => {
		const client = threadClient({ ownerId: "mod" });
		runtime.services.movePost.executeMove = async () => {
			throw new Error("boom");
		};
		const { ctx, calls } = commandContext(
			{ foro: { id: "forum2" }, motivo: "mejor foro" },
			{ client: client.asClient(), author: { id: "mod", username: "mod" } },
			client,
		);
		await new MovePostCommand().run(ctx as never);
		expect(JSON.stringify(calls.edits[0])).toContain("No se pudo mover");
	});

	test("remove-rep rejects bots and non-admin bulk removal", async () => {
		const client = new FakeClient();
		const bot = commandContext(
			{ usuario: user(TARGET, true), cantidad: 1 },
			{ client: client.asClient() },
			client,
		);
		await new RemoveRepCommand().run(bot.ctx as never);
		expect(JSON.stringify(bot.calls.writes[0])).toContain("bot");

		const bulk = commandContext(
			{ usuario: user(), cantidad: 3 },
			{
				client: client.asClient(),
				member: { roles: { keys: [CONFIG.ROLES.MODERATOR] } },
			},
			client,
		);
		await new RemoveRepCommand().run(bulk.ctx as never);
		expect(JSON.stringify(bulk.calls.writes[0])).toContain("Solo los admins");
	});

	test("remove-rep announces a role down", async () => {
		discord.members.set(`guild:${TARGET}`, {
			id: TARGET,
			username: "user",
			displayName: "user",
			roles: [CONFIG.REP_TIERS[0]?.roleId ?? ""],
		});
		await runtime.services.reputation.addRep("guild", TARGET, "giver", 1, "ayuda");
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{ usuario: user(), cantidad: 1 },
			{ client: client.asClient() },
			client,
		);
		await new RemoveRepCommand().run(ctx as never);
		expect(calls.writes.length).toBe(1);
	});

	test("stats rejects bots", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{ usuario: user(TARGET, true) },
			{ client: client.asClient() },
			client,
		);
		await new StatsCommand().run(ctx as never);
		expect(calls.writes.length).toBe(1);
	});
});
