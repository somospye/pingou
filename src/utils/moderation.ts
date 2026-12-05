import { CONFIG } from "@/config";
import type { MemberInfo } from "@/core/ports";
import type { ModActionType } from "@/core/types";

export const CASES_PER_PAGE = 6;

export function getTotalCasePages(totalCases: number): number {
	return Math.max(1, Math.ceil(totalCases / CASES_PER_PAGE));
}

export function clampPage(page: number, totalPages: number): number {
	if (!Number.isFinite(page)) return 1;
	return Math.min(Math.max(Math.trunc(page), 1), totalPages);
}

export function getCasesChunk<T>(cases: readonly T[], page: number): T[] {
	const safePage = Math.max(1, page);
	const start = (safePage - 1) * CASES_PER_PAGE;
	return cases.slice(start, start + CASES_PER_PAGE);
}

export function tierWeight(roles: readonly string[]): number {
	if (roles.includes(CONFIG.ROLES.ADMIN)) return 3;
	if (roles.includes(CONFIG.ROLES.MODERATOR)) return 2;
	if (roles.includes(CONFIG.ROLES.HELPER)) return 1;
	return 0;
}

export function hasModerationPriority(
	moderatorRoles: readonly string[],
	targetRoles: readonly string[],
): boolean {
	const moderatorWeight = tierWeight(moderatorRoles);
	const targetWeight = tierWeight(targetRoles);
	return !(targetWeight >= moderatorWeight && moderatorWeight < 3);
}

export type TargetValidation = { ok: true } | { ok: false; message: string };

export function validateTarget(input: {
	targetUserId: string;
	authorId: string;
	targetMember: Pick<MemberInfo, "roles"> | null;
	requireMember: boolean;
	moderatorRoles: readonly string[];
	selfActionMessage: string;
}): TargetValidation {
	if (input.requireMember && !input.targetMember) {
		return { ok: false, message: "No se pudo encontrar al usuario en el servidor." };
	}
	if (input.targetUserId === input.authorId) {
		return { ok: false, message: input.selfActionMessage };
	}
	if (
		input.targetMember &&
		!hasModerationPriority(input.moderatorRoles, input.targetMember.roles)
	) {
		return { ok: false, message: "No puedes sancionar a alguien de igual o mayor rango." };
	}
	return { ok: true };
}

export function limitMessage(actionType: ModActionType, limit: number): string {
	return `Has alcanzado tu límite para **${actionType}** (${limit} usos).`;
}
