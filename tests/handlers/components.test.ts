import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import AIReplyButton from "@/components/aiReply";
import AISourceButton from "@/components/aiSourceButton";
import BumpRoleButton from "@/components/bumpRoleButton";
import JobModal from "@/components/jobModal";
import MovePostVoteButton from "@/components/movePostVoteButton";
import ThreadReportButton from "@/components/threadReportButton";
import { CONFIG } from "@/config/constants";
import { parseEnv } from "@/config/env";
import { systemClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { CUSTOM_IDS } from "@/discord/customIds";
import { componentContext, FakeClient, modalContext } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const TARGET = "123456789012345678";

describe("components smoke", () => {
	let database: TestDatabase;
	let runtime: Runtime;
	let discord: FakeDiscord;

	beforeAll(async () => {
		database = await createTestDatabase();
		discord = new FakeDiscord();
		runtime = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "token", POSTGRES_URL: "postgres://test" }),
			database,
			discord,
			clock: systemClock,
			logger: silentLogger,
		});
		setRuntime(runtime);
	});

	afterAll(async () => {
		resetRuntime();
		await database.close();
	});

	test("aiSourceButton explains expired keys", async () => {
		const missing = componentContext(CUSTOM_IDS.aiSources("abcdef12"));
		await new AISourceButton().run(missing.ctx);
		expect(JSON.stringify(missing.calls.writes[0])).toContain("ya no están disponibles");

		await runtime.memory.saveSources("abcdef12", ["https://a.dev", "https://b.dev"]);
		const found = componentContext(CUSTOM_IDS.aiSources("abcdef12"));
		await new AISourceButton().run(found.ctx);
		expect(JSON.stringify(found.calls.writes[0])).toContain("https://a.dev");
	});

	test("bumpRoleButton toggles the reminder role", async () => {
		const client = new FakeClient();
		discord.roleList = [{ id: CONFIG.ROLES.BUMP, name: "bump" }];
		const { ctx, calls } = componentContext(
			CUSTOM_IDS.bumpToggle,
			{ client: client.asClient(), member: { roles: { keys: [] } } },
			client,
		);
		await new BumpRoleButton().run(ctx);
		expect(
			discord.roles.some((entry) => entry.action === "add" && entry.roleId === CONFIG.ROLES.BUMP),
		).toBe(true);
		expect(calls.edits.length).toBe(1);
	});

	test("jobModal publishes for priority staff", async () => {
		const client = new FakeClient();
		const { ctx, calls } = modalContext(
			CUSTOM_IDS.jobModal,
			{
				title: "Dev",
				description: "desc",
				requirements: "req",
				salary: "1000",
				contact: "mail",
			},
			{
				client: client.asClient(),
				member: { roles: { keys: [CONFIG.ROLES.RECRUITER] } },
			},
			client,
		);
		await new JobModal().run(ctx);
		expect(
			discord.messages.some((message) => message.channelId === CONFIG.CHANNELS.JOBS_OFFERS),
		).toBe(true);
		expect(calls.writes.length).toBe(1);
	});

	test("jobModal sends regular users to verification", async () => {
		const client = new FakeClient();
		const { ctx, calls } = modalContext(
			CUSTOM_IDS.jobModal,
			{
				title: "Dev",
				description: "desc",
				requirements: "req",
				salary: "1000",
				contact: "mail",
			},
			{ client: client.asClient(), member: { roles: { keys: [] } } },
			client,
		);
		await new JobModal().run(ctx);
		expect(
			discord.messages.some((message) => message.channelId === CONFIG.CHANNELS.JOBS_VERIFICATION),
		).toBe(true);
		expect(calls.writes.length).toBe(1);
	});

	test("movePostVoteButton registers one vote per user", async () => {
		await runtime.services.movePost.createPending({
			threadId: "thread",
			targetForumId: "forum2",
			reason: "mejor foro",
			initiatorId: "initiator",
		});
		const client = new FakeClient();
		const first = componentContext(
			CUSTOM_IDS.moveVote,
			{
				client: client.asClient(),
				author: { id: "voter", username: "voter" },
				channelId: "thread",
			},
			client,
		);
		await new MovePostVoteButton().run(first.ctx);
		expect(first.calls.edits.length).toBe(1);

		const second = componentContext(
			CUSTOM_IDS.moveVote,
			{
				client: client.asClient(),
				author: { id: "voter", username: "voter" },
				channelId: "thread",
			},
			client,
		);
		await new MovePostVoteButton().run(second.ctx);
		expect(JSON.stringify(second.calls.writes[0])).toContain("Ya votaste");
	});

	test("threadReportButton opens the report modal", async () => {
		let opened = false;
		const client = new FakeClient();
		const { ctx } = componentContext(
			CUSTOM_IDS.threadReport("123456789012345678", "987654321098765432"),
			{ client: client.asClient(), modal: async () => (opened = true) },
			client,
		);
		await new ThreadReportButton().run(ctx);
		expect(opened).toBe(true);
	});

	test("aiReplyButton disables itself and posts the AI answer", async () => {
		const originalAsk = runtime.ai.ask;
		runtime.ai.ask = (async () => ({
			text: "Respuesta desde el foro",
			sources: [],
			refused: false,
			failed: false,
			redacted: false,
			tier: "FAST" as const,
		})) as typeof runtime.ai.ask;
		const client = new FakeClient();
		const { ctx, calls } = componentContext(
			CUSTOM_IDS.aiForumReply,
			{ client: client.asClient(), channelId: "thread" },
			client,
		);
		await new AIReplyButton().run(ctx);
		expect(calls.updates.length).toBe(1);
		expect(JSON.stringify(client.calls.messages)).toContain("Respuesta desde el foro");
		runtime.ai.ask = originalAsk;
	});

	test("unknown or malformed custom ids are not handled", async () => {
		expect(new AISourceButton().filter(componentContext("ai-sources:zzz").ctx)).toBe(false);
		expect(new JobModal().filter(modalContext("job-modal-other", {}).ctx)).toBe(false);
		expect(new ThreadReportButton().filter(componentContext("thread-report:bad").ctx)).toBe(false);
		void TARGET;
	});
});
