export const CUSTOM_IDS = {
	aiSources: (key: string) => `ai-sources:${key}`,
	aiForumReply: "foro-respuesta-ia",
	aiForgetConfirm: (userId: string) => `ai-forget-ok:${userId}`,
	aiForgetCancel: "ai-forget-no",
	bumpToggle: "bump-role-toggle",
	casePrev: (userId: string, page: number) => `case-prev_${userId}_${page}`,
	caseNext: (userId: string, page: number) => `case-next_${userId}_${page}`,
	jobApprove: (userId: string) => `job-approve-${userId}`,
	jobReject: (userId: string) => `job-reject-${userId}`,
	jobModal: "job-modal",
	moveVote: "move-post-vote",
	repApprove: (index: number) => `rep-approve-${index}`,
	repRejectAll: "rep-reject-all",
	reportUser: (userId: string) => `report:user:${userId}`,
	reportMessage: (channelId: string, messageId: string) => `report:msg:${channelId}:${messageId}`,
	threadClose: (kind: string, authorId: string) => `thread-close:${kind}:${authorId}`,
	threadCloseConfirm: (kind: string, authorId: string) => `thread-close-ok:${kind}:${authorId}`,
	threadCloseCancel: "thread-close-no",
	threadReport: (channelId: string, messageId: string) => `thread-report:${channelId}:${messageId}`,
	suggestionDeleteModal: "suggestion-delete-modal",
	suggestionSelect: "suggestion",
	suggestionDeleteConfirm: (messageId: string) => `suggestion-delete-ok:${messageId}`,
	suggestionDeleteCancel: "suggestion-delete-no",
	scamAppeal: (guildId: string, caseId: number) => `scam-appeal:${guildId}:${caseId}`,
	scamAppealModal: (guildId: string, caseId: number) => `scam-appeal-modal:${guildId}:${caseId}`,
	scamAppealAccept: (guildId: string, caseId: number, userId: string) =>
		`scam-appeal-ok:${guildId}:${caseId}:${userId}`,
	scamAppealReject: (guildId: string, caseId: number, userId: string) =>
		`scam-appeal-no:${guildId}:${caseId}:${userId}`,
	/** Modal de respuesta del moderador; lleva el mensaje de la apelación para cerrarla. */
	scamAppealAnswer: (accepted: boolean, caseId: number, userId: string, messageId: string) =>
		`scam-appeal-answer:${accepted ? "ok" : "no"}:${caseId}:${userId}:${messageId}`,
	scamSuspectDelete: (channelId: string, messageId: string, userId: string) =>
		`scam-suspect-del:${channelId}:${messageId}:${userId}`,
	scamSuspectIgnore: (channelId: string, messageId: string, userId: string) =>
		`scam-suspect-ok:${channelId}:${messageId}:${userId}`,
} as const;

/** Id del mensaje de la sugerencia en el botón de confirmar, o null. */
export function parseSuggestionDelete(customId: string): string | null {
	const match = /^suggestion-delete-ok:(\d+)$/.exec(customId);
	return match?.[1] ?? null;
}

export type ThreadNoticeKind = "job" | "service" | "project";

export function parseAiSources(customId: string): string | null {
	const match = /^ai-sources:([a-f0-9]{8})$/.exec(customId);
	return match?.[1] ?? null;
}

export function parseAiForgetConfirm(customId: string): string | null {
	const match = /^ai-forget-ok:(\d{17,20})$/.exec(customId);
	return match?.[1] ?? null;
}

export function parseCaseButton(
	customId: string,
): { action: "prev" | "next"; userId: string; page: number } | null {
	const match = /^case-(prev|next)_(\d{17,20})_(\d{1,4})$/.exec(customId);
	if (!match?.[1] || !match[2] || !match[3]) return null;
	return {
		action: match[1] === "prev" ? "prev" : "next",
		userId: match[2],
		page: Number.parseInt(match[3], 10),
	};
}

export function parseJobButton(
	customId: string,
): { action: "approve" | "reject"; userId: string } | null {
	const match = /^job-(approve|reject)-(\d{17,20})$/.exec(customId);
	if (!match?.[1] || !match[2]) return null;
	return { action: match[1] === "approve" ? "approve" : "reject", userId: match[2] };
}

export function parseReport(
	customId: string,
): { kind: "user" | "msg"; first: string; second?: string } | null {
	const user = /^report:user:(\d{17,20})$/.exec(customId);
	if (user?.[1]) return { kind: "user", first: user[1] };
	const message = /^report:msg:(\d{17,20}):(\d{17,20})$/.exec(customId);
	if (message?.[1] && message[2]) return { kind: "msg", first: message[1], second: message[2] };
	return null;
}

export function parseThreadClose(
	customId: string,
): { confirm: boolean; kind: ThreadNoticeKind; authorId: string } | null {
	const confirm = /^thread-close-ok:(job|service|project):(\d{17,20})$/.exec(customId);
	if (confirm?.[1] && confirm[2]) {
		return { confirm: true, kind: confirm[1] as ThreadNoticeKind, authorId: confirm[2] };
	}
	const open = /^thread-close:(job|service|project):(\d{17,20})$/.exec(customId);
	if (open?.[1] && open[2]) {
		return { confirm: false, kind: open[1] as ThreadNoticeKind, authorId: open[2] };
	}
	return null;
}

export function parseThreadReport(
	customId: string,
): { channelId: string; messageId: string } | null {
	const match = /^thread-report:(\d{17,20}):(\d{17,20})$/.exec(customId);
	if (!match?.[1] || !match[2]) return null;
	return { channelId: match[1], messageId: match[2] };
}

/** Botón "Apelar" del MD o envío de su modal. */
export function parseScamAppeal(
	customId: string,
): { modal: boolean; guildId: string; caseId: number } | null {
	const match = /^scam-appeal(-modal)?:(\d+):(\d+)$/.exec(customId);
	if (!match?.[2] || !match[3]) return null;
	return { modal: Boolean(match[1]), guildId: match[2], caseId: Number(match[3]) };
}

/** Botones del moderador sobre una apelación. */
export function parseScamAppealReview(
	customId: string,
): { accepted: boolean; guildId: string; caseId: number; userId: string } | null {
	const match = /^scam-appeal-(ok|no):(\d+):(\d+):(\d+)$/.exec(customId);
	if (!match?.[2] || !match[3] || !match[4]) return null;
	return {
		accepted: match[1] === "ok",
		guildId: match[2],
		caseId: Number(match[3]),
		userId: match[4],
	};
}

/** Botones del aviso de mensaje sospechoso. */
export function parseScamSuspect(
	customId: string,
): { remove: boolean; channelId: string; messageId: string; userId: string } | null {
	const match = /^scam-suspect-(del|ok):(\d+):(\d+):(\d+)$/.exec(customId);
	if (!match?.[2] || !match[3] || !match[4]) return null;
	return { remove: match[1] === "del", channelId: match[2], messageId: match[3], userId: match[4] };
}

/** Envío del modal de respuesta del moderador a una apelación. */
export function parseScamAppealAnswer(
	customId: string,
): { accepted: boolean; caseId: number; userId: string; messageId: string } | null {
	const match = /^scam-appeal-answer:(ok|no):(\d+):(\d+):(\d+)$/.exec(customId);
	if (!match?.[2] || !match[3] || !match[4]) return null;
	return {
		accepted: match[1] === "ok",
		caseId: Number(match[2]),
		userId: match[3],
		messageId: match[4],
	};
}
