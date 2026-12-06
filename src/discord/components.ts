import { ActionRow, Button } from "seyfert";
import { ButtonStyle } from "seyfert/lib/types";
import { CUSTOM_IDS } from "./customIds";

export function casePaginationRow(
	userId: string,
	page: number,
	totalPages: number,
): ActionRow<Button> {
	return new ActionRow<Button>().addComponents(
		new Button()
			.setCustomId(CUSTOM_IDS.casePrev(userId, page))
			.setLabel("Anterior")
			.setStyle(ButtonStyle.Secondary)
			.setDisabled(page <= 1),
		new Button()
			.setCustomId(CUSTOM_IDS.caseNext(userId, page))
			.setLabel("Siguiente")
			.setStyle(ButtonStyle.Secondary)
			.setDisabled(page >= totalPages),
	);
}

export function jobReviewRow(userId: string): ActionRow<Button> {
	return new ActionRow<Button>().addComponents(
		new Button()
			.setCustomId(CUSTOM_IDS.jobApprove(userId))
			.setLabel("Aprobar")
			.setStyle(ButtonStyle.Success),
		new Button()
			.setCustomId(CUSTOM_IDS.jobReject(userId))
			.setLabel("Rechazar")
			.setStyle(ButtonStyle.Danger),
	);
}

export function bumpRow(): ActionRow<Button> {
	return new ActionRow<Button>().addComponents(
		new Button()
			.setCustomId(CUSTOM_IDS.bumpToggle)
			.setLabel("Recuérdame bumpear")
			.setStyle(ButtonStyle.Primary),
	);
}

export function forumAiRow(disabled = false): ActionRow<Button> {
	return new ActionRow<Button>().addComponents(
		new Button()
			.setCustomId(CUSTOM_IDS.aiForumReply)
			.setLabel("Responder con IA")
			.setEmoji("🤖")
			.setStyle(ButtonStyle.Primary)
			.setDisabled(disabled),
	);
}

export function moveVoteRow(votes: number, required: number): ActionRow<Button> {
	return new ActionRow<Button>().addComponents(
		new Button()
			.setCustomId(CUSTOM_IDS.moveVote)
			.setLabel(`Votar a favor (${votes}/${required})`)
			.setStyle(ButtonStyle.Primary),
	);
}

export function repApproveRow(receivers: ReadonlyArray<{ id: string }>): ActionRow<Button> {
	return new ActionRow<Button>().addComponents(
		...receivers.map((_receiver, index) =>
			new Button()
				.setCustomId(CUSTOM_IDS.repApprove(index))
				.setLabel(`${index + 1}`)
				.setStyle(ButtonStyle.Primary),
		),
		new Button()
			.setCustomId(CUSTOM_IDS.repRejectAll)
			.setLabel("Eliminar")
			.setStyle(ButtonStyle.Secondary),
	);
}

export function threadCloseConfirmRow(kind: string, authorId: string): ActionRow<Button> {
	return new ActionRow<Button>().addComponents(
		new Button()
			.setCustomId(CUSTOM_IDS.threadCloseConfirm(kind, authorId))
			.setLabel("Cerrar")
			.setStyle(ButtonStyle.Danger),
		new Button()
			.setCustomId(CUSTOM_IDS.threadCloseCancel)
			.setLabel("Cancelar")
			.setStyle(ButtonStyle.Secondary),
	);
}
