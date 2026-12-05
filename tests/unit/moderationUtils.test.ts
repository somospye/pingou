import { describe, expect, test } from "bun:test";
import { CONFIG } from "@/config/constants";
import {
	CASES_PER_PAGE,
	clampPage,
	getCasesChunk,
	getTotalCasePages,
	hasModerationPriority,
	tierWeight,
	validateTarget,
} from "@/utils/moderation";

describe("moderation utils", () => {
	test("pagination clamps and chunks", () => {
		expect(CASES_PER_PAGE).toBe(6);
		expect(getTotalCasePages(0)).toBe(1);
		expect(getTotalCasePages(7)).toBe(2);
		expect(clampPage(0, 3)).toBe(1);
		expect(clampPage(9, 3)).toBe(3);
		expect(getCasesChunk([1, 2, 3, 4, 5, 6, 7], 2)).toEqual([7]);
	});

	test("tier weights and priority", () => {
		expect(tierWeight([CONFIG.ROLES.ADMIN])).toBe(3);
		expect(tierWeight([CONFIG.ROLES.MODERATOR])).toBe(2);
		expect(tierWeight([CONFIG.ROLES.HELPER])).toBe(1);
		expect(tierWeight([])).toBe(0);
		expect(hasModerationPriority([CONFIG.ROLES.ADMIN], [CONFIG.ROLES.ADMIN])).toBe(true);
		expect(hasModerationPriority([CONFIG.ROLES.MODERATOR], [CONFIG.ROLES.ADMIN])).toBe(false);
		expect(hasModerationPriority([CONFIG.ROLES.MODERATOR], [CONFIG.ROLES.HELPER])).toBe(true);
	});

	test("validates self and higher-ranked targets", () => {
		expect(
			validateTarget({
				targetUserId: "1",
				authorId: "1",
				targetMember: null,
				requireMember: false,
				moderatorRoles: [],
				selfActionMessage: "no",
			}),
		).toEqual({ ok: false, message: "no" });

		expect(
			validateTarget({
				targetUserId: "2",
				authorId: "1",
				targetMember: { roles: [CONFIG.ROLES.ADMIN] },
				requireMember: true,
				moderatorRoles: [CONFIG.ROLES.MODERATOR],
				selfActionMessage: "no",
			}),
		).toEqual({ ok: false, message: "No puedes sancionar a alguien de igual o mayor rango." });

		expect(
			validateTarget({
				targetUserId: "2",
				authorId: "1",
				targetMember: null,
				requireMember: false,
				moderatorRoles: [],
				selfActionMessage: "no",
			}),
		).toEqual({ ok: true });
	});
});
