import { describe, expect, test } from "bun:test";
import { CONFIG } from "@/config/constants";
import { createLogger } from "@/core/logger";
import { SeyfertDiscordApi } from "@/discord/api";
import {
	bumpRow,
	casePaginationRow,
	jobReviewRow,
	moveVoteRow,
	repApproveRow,
	threadCloseConfirmRow,
} from "@/discord/components";
import { buildCloseConfirm, buildStatus, buildThreadNotice } from "@/discord/notices";
import { repostAsUser } from "@/discord/webhooks";
import { FakeClient } from "../helpers/context";

describe("logger and V2 notices", () => {
	test("creates a silent logger in tests", () => {
		expect(createLogger({ NODE_ENV: "test", LOG_LEVEL: "info" }).level).toBe("silent");
	});

	test("builds thread notices and confirmations", () => {
		const notice = buildThreadNotice({
			kind: "job",
			authorId: "123456789012345678",
			channelId: "123456789012345678",
			messageId: "987654321098765432",
		});
		expect(notice.components).toHaveLength(1);
		expect(notice.flags).toBe(32768);

		const confirm = buildCloseConfirm("service", "123456789012345678", true);
		expect(JSON.stringify(confirm)).toContain("Cerrar");

		const status = buildStatus("Listo", "detalle", { ephemeral: true });
		expect(status.flags).toBe(32768 + 64);
	});

	test("builds component rows", () => {
		const rows = [
			casePaginationRow("123456789012345678", 1, 2),
			jobReviewRow("123456789012345678"),
			bumpRow(),
			moveVoteRow(1, 3),
			repApproveRow([{ id: "1" }, { id: "2" }]),
			threadCloseConfirmRow("job", "123456789012345678"),
		];
		for (const row of rows) {
			expect(row.toJSON().components.length).toBeGreaterThan(0);
		}
	});
});

describe("Seyfert adapter", () => {
	test("delegates every operation to the client", async () => {
		const client = new FakeClient({ thread: true });
		client.invites.guilds.list = async () => [
			{ code: "abc", uses: 2, inviter: { id: "1" }, maxUses: 0, maxAge: 0, createdAt: null },
		];
		const api = new SeyfertDiscordApi(client.asClient());

		expect((await api.sendMessage("c", { content: "hola" })).id).toBe("sent");
		await api.editMessage("c", "m", { content: "edit" });
		await api.deleteMessage("c", "m");
		await api.sendDM("u", { content: "dm" });
		expect((await api.fetchMember("g", "u"))?.id).toBe("u");
		await api.addRole("g", "u", "r");
		await api.removeRole("g", "u", "r");
		await api.setVoiceMute("g", "u", true);
		expect(await api.fetchGuildName("g")).toBe("guild");
		expect((await api.listInvites("g"))[0]?.code).toBe("abc");
		expect((await api.createForumPost("f", "name", { content: "x" })).id).toBe("new-thread");
		await api.deleteChannel("c");
		expect((await api.fetchChannel("c"))?.isThread).toBe(true);
		expect((await api.fetchMessage("c", "m"))?.content).toBe("contenido");
		expect(await api.listRoles("g")).toEqual([]);
		expect((await api.createRole("g", "new")).id).toBe("created-role");
	});

	test("reposts censored messages through a webhook", async () => {
		const writes: unknown[] = [];
		const client = {
			channels: {
				fetch: async () => ({ id: "c", isThread: () => false }),
			},
			webhooks: {
				listFromChannel: async () => [{ id: "w", token: "t", name: "Pingou" }],
				create: async () => ({ id: "w", token: "t" }),
				writeMessage: async (...args: unknown[]) => {
					writes.push(args);
				},
			},
		};
		await repostAsUser(
			client as never,
			{
				channelId: "c",
				content: "malo",
				author: { username: "user", avatarURL: () => undefined },
				member: { displayName: "user", avatarURL: () => undefined },
			} as never,
			"m**o",
		);
		expect(writes).toHaveLength(1);
		void CONFIG;
	});
});
