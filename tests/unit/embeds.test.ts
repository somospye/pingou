import { describe, expect, test } from "bun:test";
import {
	adRepostDMEmbed,
	casesEmbed,
	errorEmbed,
	jobOfferEmbed,
	memberJoinEmbed,
	modActionEmbed,
	pingEmbed,
	repTopEmbed,
	successEmbed,
} from "@/discord/embeds";

describe("embeds", () => {
	test("success and error colors", () => {
		expect(successEmbed("ok", "detail").toJSON()).toMatchObject({
			title: "ok",
			description: "detail",
			color: 0x2ecc71,
		});
		expect(errorEmbed("bad").toJSON()).toMatchObject({ title: "bad", color: 0xe74c3c });
	});

	test("job offer truncates long fields", () => {
		const embed = jobOfferEmbed({
			title: "Dev",
			description: "x".repeat(2000),
			requirements: "y".repeat(2000),
			salary: null,
			contact: "mail@example.com",
			authorName: "Pingou",
		}).toJSON();
		expect(embed.title).toBe("OFERTA: Dev");
		expect(embed.fields?.[0]?.value.length).toBeLessThanOrEqual(1024);
		expect(embed.fields?.[2]?.value).toBe("A convenir");
	});

	test("cases embed clamps the page footer", () => {
		const embed = casesEmbed({
			targetTag: "user",
			targetId: "123",
			totalCases: 0,
			page: 1,
			totalPages: 1,
			cases: [],
		}).toJSON();
		expect(embed.description).toContain("sin casos");
		expect(embed.footer?.text).toContain("Página 1 de 1");
	});

	test("mod action includes case footer", () => {
		const embed = modActionEmbed({
			caseId: 7,
			type: "ban",
			targetUserId: "1",
			targetTag: "target",
			moderatorId: "2",
			moderatorTag: "mod",
			reason: "spam",
			targetAvatar: "https://cdn.example/avatar.png",
		}).toJSON();
		expect(embed.footer?.text).toBe("Caso #7");
		expect(embed.title).toBe("Usuario Baneado");
	});

	test("rep top renders medals", () => {
		const embed = repTopEmbed({
			users: [
				{ userId: "1", points: 10 },
				{ userId: "2", points: 5 },
			],
		}).toJSON();
		expect(embed.description).toContain("🥇");
		expect(embed.description).toContain("🥈");
	});

	test("misc embeds serialize", () => {
		expect(pingEmbed(42).toJSON().description).toContain("42ms");
		expect(
			adRepostDMEmbed({ channelId: "1", windowDays: 7, retryTimestamp: 1_700_000_000 }).toJSON()
				.description,
		).toContain("<#1>");
		expect(
			memberJoinEmbed({
				userId: "1",
				username: "new",
				inviteCode: "abc",
				inviterId: null,
				inviteUses: 1,
				inviteMaxUses: 0,
				inviteMaxAge: 0,
				inviteCreatedAt: null,
				inviterStats: null,
			}).toJSON().fields?.[1]?.value,
		).toBe("1 / ∞");
	});
});
