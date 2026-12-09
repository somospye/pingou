import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { MessageFlags } from "seyfert/lib/types";
import { silentLogger } from "@/core/logger";
import {
	adRepostDMCard,
	COLORS,
	card,
	casesCard,
	ephemeral,
	errorCard,
	forEdit,
	jobOfferCard,
	markRepHelperApproved,
	memberJoinCard,
	modActionCard,
	pingCard,
	postMovedCard,
	type RawComponent,
	repNotificationCard,
	repTopCard,
	successCard,
	withRows,
} from "@/discord/cards";
import { repApproveRow } from "@/discord/components";
import { EMOJIS, emoji, resetEmojis, syncAppEmojis } from "@/discord/emojis";
import { cardColor, cardJson, cardText } from "../helpers/cards";

afterEach(() => resetEmojis());

describe("cards", () => {
	test("status cards use Components V2 and their color", () => {
		const ok = successCard("Listo", "detalle");
		expect(ok.flags & MessageFlags.IsComponentsV2).toBeTruthy();
		expect(cardColor(ok)).toBe(COLORS.green);
		expect(cardText(ok)).toContain("**✅ Listo**");
		expect(cardText(ok)).toContain("-# detalle");
		expect(cardColor(errorCard("Mal"))).toBe(COLORS.red);
	});

	test("ephemeral keeps the V2 flag", () => {
		const flags = ephemeral(successCard("x")).flags;
		expect(flags & MessageFlags.Ephemeral).toBeTruthy();
		expect(flags & MessageFlags.IsComponentsV2).toBeTruthy();
	});

	test("card puts the thumbnail in a section and the footer after a separator", () => {
		const built = card({
			color: 1,
			icon: "info",
			title: "Título",
			subtitle: "sub",
			body: ["uno", "", null, false, "dos"],
			thumbnail: "https://cdn.example/a.png",
			footer: ["pie", null, "más"],
		});
		const [container] = cardJson(built);
		const types = container?.components?.map((component) => component.type);
		expect(types).toEqual([9, 14, 10]);
		const text = cardText(built);
		expect(text).toContain("### ℹ️ Título\n-# sub");
		expect(text).toContain("uno\n\ndos");
		expect(text).toContain("-# pie · más");
	});

	test("withRows adds the buttons inside the container and forEdit clears legacy fields", () => {
		const built = withRows(successCard("x"), repApproveRow([{ id: "1" }]));
		expect(cardJson(built)[0]?.components?.at(-1)?.type).toBe(1);
		expect(forEdit(built)).toMatchObject({ content: null, embeds: [] });
	});

	test("job offer truncates long text and defaults the salary", () => {
		const text = cardText(
			jobOfferCard({
				title: "Dev",
				description: "x".repeat(2000),
				requirements: "y".repeat(2000),
				salary: null,
				contact: "mail@example.com",
				authorName: "Pingou",
			}),
		);
		expect(text).toContain("### 💼 Dev");
		expect(text).toContain("A convenir");
		expect(text.length).toBeLessThan(2400);
	});

	test("cases card shows the empty state and the page", () => {
		const text = cardText(
			casesCard({
				targetTag: "user",
				targetId: "123",
				totalCases: 0,
				page: 1,
				totalPages: 1,
				cases: [],
			}),
		);
		expect(text).toContain("no tiene casos");
		expect(text).toContain("Página 1 de 1");
	});

	test("mod action shows the case, the moderator and the avatar", () => {
		const built = modActionCard({
			caseId: 7,
			type: "ban",
			targetUserId: "1",
			targetTag: "target",
			moderatorId: "2",
			moderatorTag: "mod",
			reason: "spam",
			duration: 0,
			targetAvatar: "https://cdn.example/avatar.png",
		});
		const text = cardText(built);
		expect(text).toContain("Usuario Baneado · Caso #7");
		expect(text).toContain("mod (<@2>)");
		expect(text).not.toContain("Duración");
		expect(cardColor(built)).toBe(COLORS.red);
		expect(cardJson(built)[0]?.components?.[0]?.type).toBe(9);
	});

	test("rankings, ping, ad repost and member join", () => {
		const top = cardText(
			repTopCard({
				users: [
					{ userId: "1", points: 10 },
					{ userId: "2", points: 5 },
				],
			}),
		);
		expect(top).toContain("🥇");
		expect(top).toContain("🥈");
		expect(cardText(repTopCard({ users: [] }))).toContain("Sin datos");
		expect(cardText(pingCard(42))).toContain("42 ms");
		expect(
			cardText(adRepostDMCard({ channelId: "1", windowDays: 7, retryTimestamp: 1_700_000_000 })),
		).toContain("<#1>");
		const join = cardText(
			memberJoinCard({
				userId: "1",
				username: "new",
				inviteCode: "abc",
				inviterId: null,
				inviteUses: 1,
				inviteMaxUses: 0,
				inviteMaxAge: 0,
				inviteCreatedAt: null,
				inviterStats: null,
			}),
		);
		expect(join).toContain("1 de ∞");
		expect(join).toContain("nunca");
	});

	test("moved post keeps the original text on top", () => {
		const withContent = cardText(
			postMovedCard({
				sourceForumId: "1",
				movedById: "2",
				reason: "otro foro",
				content: "Mi duda",
			}),
		);
		expect(withContent.startsWith("Mi duda")).toBe(true);
		expect(withContent).toContain("Movido desde <#1> por <@2>");
		expect(cardText(postMovedCard({ sourceForumId: "1", movedById: "2", reason: "x" }))).toContain(
			"Post movido",
		);
	});

	test("markRepHelperApproved strikes the helper and swaps the buttons", () => {
		const notification = withRows(
			repNotificationCard({
				giverId: "g",
				giverName: "giver",
				receivers: [
					{ id: "a", name: "ana" },
					{ id: "b", name: "beto" },
				],
				messageUrl: "https://discord.com/x",
				channelId: "c",
				thanksContent: "gracias",
				referencedContent: null,
			}),
			repApproveRow([{ id: "a" }, { id: "b" }]),
		);
		const row: RawComponent = { type: 1, components: [] };
		const updated = markRepHelperApproved(cardJson(notification), 1, "mod", row);
		const text = cardText({ components: updated });
		expect(text).toContain("~~**2.** <@b> (beto)~~ ✅ rep de <@mod>");
		expect(text).toContain("**1.** <@a> (ana)");
		expect(updated[0]?.components?.at(-1)).toBe(row);
	});
});

describe("app emojis", () => {
	test("falls back to unicode until synced", () => {
		expect(emoji("ban")).toBe(EMOJIS.ban);
	});

	test("syncs existing emojis and uploads only the missing ones", async () => {
		const dir = await mkdtemp(path.join(tmpdir(), "emojis-"));
		await writeFile(path.join(dir, "ban.png"), "x");
		await writeFile(path.join(dir, "kick.png"), "x");
		await writeFile(path.join(dir, "unknown.png"), "x");
		await writeFile(path.join(dir, "notes.txt"), "x");
		const created: string[] = [];
		const result = await syncAppEmojis(
			{
				list: async () => [
					{ id: "10", name: "ban" },
					{ id: "11", name: "rickroll" },
				],
				create: async (name) => {
					created.push(name);
					if (name === "kick") return { id: "20", name };
					throw new Error("no");
				},
			},
			silentLogger,
			dir,
		);
		expect(created).toEqual(["kick"]);
		expect(result).toEqual({ uploaded: ["kick"], failed: [] });
		expect(emoji("ban")).toBe("<:ban:10>");
		expect(emoji("kick")).toBe("<:kick:20>");
	});

	test("keeps the fallback when an upload fails or the folder is missing", async () => {
		const dir = await mkdtemp(path.join(tmpdir(), "emojis-"));
		await writeFile(path.join(dir, "mute.png"), "x");
		const result = await syncAppEmojis(
			{
				list: async () => [],
				create: async () => {
					throw new Error("no");
				},
			},
			silentLogger,
			dir,
		);
		expect(result.failed).toEqual(["mute"]);
		expect(emoji("mute")).toBe(EMOJIS.mute);
		expect(
			await syncAppEmojis(
				{ list: async () => [], create: async () => ({ id: "1", name: "x" }) },
				silentLogger,
				"/no/existe",
			),
		).toEqual({ uploaded: [], failed: [] });
	});
});
