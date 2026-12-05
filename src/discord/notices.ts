import { ActionRow, Button, Container, Section, Separator, TextDisplay, Thumbnail } from "seyfert";
import { ButtonStyle, MessageFlags } from "seyfert/lib/types";
import { CUSTOM_IDS, type ThreadNoticeKind } from "./customIds";

export const THREAD_NOTICE_KINDS: readonly ThreadNoticeKind[] = ["job", "service", "project"];

const STAFF_NOTE =
	"-# El staff no interviene en tratos entre usuarios. Si tienes pruebas de una estafa, repórtala.";
const CONFIRM_COLOR = 0x5865f2;

interface NoticeCopy {
	color: number;
	header: (authorId: string) => string;
	body: string;
	closeHint: string;
	closeLabel: string;
	reportLabel: string;
	closedTitle: string;
	confirmTitle: string;
	confirmDetail: string;
}

export const NOTICES: Record<ThreadNoticeKind, NoticeCopy> = {
	job: {
		color: 0x5865f2,
		header: (authorId) =>
			`## Oferta de empleo\nPublicada por <@${authorId}>. Postúlate en este hilo o escríbele por MD.`,
		body: [
			"### Antes de postularte",
			"- **Nunca pagues** para postularte ni para empezar a trabajar.",
			"- No compartas documentos ni datos bancarios sin verificar la empresa.",
			"- Acuerda el pago y los plazos por escrito.",
			"- Si el trabajo es por proyecto, cobra por hitos.",
		].join("\n"),
		closeHint: "-# **¿Ya cubriste el puesto?** Cierra la convocatoria.",
		closeLabel: "Cerrar convocatoria",
		reportLabel: "Reportar Oferta",
		closedTitle: "Convocatoria cerrada",
		confirmTitle: "**¿Cerrar convocatoria?**",
		confirmDetail: "-# El hilo se bloqueará y nadie más podrá responder ni postularse.",
	},
	service: {
		color: 0xf1c40f,
		header: (authorId) =>
			`## Servicio ofrecido\nPor <@${authorId}>. Pide un presupuesto en este hilo o escríbele por MD.`,
		body: [
			"### Si vas a contratar",
			"- Pide ver trabajos anteriores.",
			"- Acuerden el alcance, el precio y los plazos por escrito.",
			"- Paguen por hitos, **nunca todo por adelantado**.",
			"### Si ofreces el servicio",
			"- **No ejecutes** archivos ni repositorios que te mande un cliente sin revisarlos.",
		].join("\n"),
		closeHint: "-# **¿Ya no tomas trabajos?** Cierra la publicación.",
		closeLabel: "Cerrar publicación",
		reportLabel: "Reportar Servicio",
		closedTitle: "Publicación cerrada",
		confirmTitle: "**¿Cerrar publicación?**",
		confirmDetail: "-# El hilo se bloqueará y nadie más podrá responder.",
	},
	project: {
		color: 0x5865f2,
		header: (authorId) =>
			`## Proyecto no pago\nPublicado por <@${authorId}>. Si quieres sumarte, responde en este hilo o escríbele por MD.`,
		body: [
			"### Antes de sumarte",
			"- Acuerden por escrito qué aporta cada uno y de quién es el código.",
			"- Pide ver el repositorio o una demo antes de comprometerte.",
			"- **Nunca pagues** para participar en un proyecto.",
			"- **No ejecutes** archivos ni repositorios sin revisarlos.",
		].join("\n"),
		closeHint: "-# **¿Ya armaste el equipo?** Cierra la convocatoria.",
		closeLabel: "Cerrar convocatoria",
		reportLabel: "Reportar Proyecto",
		closedTitle: "Convocatoria cerrada",
		confirmTitle: "**¿Cerrar convocatoria?**",
		confirmDetail: "-# El hilo se bloqueará y nadie más podrá responder ni sumarse.",
	},
};

export function buildThreadNotice(data: {
	kind: ThreadNoticeKind;
	authorId: string;
	channelId: string;
	messageId: string;
	iconUrl?: string;
}) {
	const notice = NOTICES[data.kind];
	const headerText = new TextDisplay().setContent(notice.header(data.authorId));
	const header = data.iconUrl
		? new Section().addComponents(headerText).setAccessory(new Thumbnail().setMedia(data.iconUrl))
		: headerText;

	return {
		components: [
			new Container()
				.setColor(notice.color)
				.addComponents(
					header,
					new Separator(),
					new TextDisplay().setContent(notice.body),
					new Separator(),
					new TextDisplay().setContent(`${notice.closeHint}\n${STAFF_NOTE}`),
					new ActionRow<Button>().setComponents([
						new Button()
							.setCustomId(CUSTOM_IDS.threadClose(data.kind, data.authorId))
							.setLabel(notice.closeLabel)
							.setStyle(ButtonStyle.Danger),
						new Button()
							.setCustomId(CUSTOM_IDS.threadReport(data.channelId, data.messageId))
							.setLabel(notice.reportLabel)
							.setStyle(ButtonStyle.Secondary),
					]),
				),
		],
		flags: MessageFlags.IsComponentsV2,
		allowed_mentions: { users: [data.authorId] },
	};
}

export function buildCloseConfirm(kind: ThreadNoticeKind, authorId: string, byStaff: boolean) {
	const notice = NOTICES[kind];
	const staffLine = byStaff
		? "\nNo es tu publicación. Ciérrala solo si tienes un motivo. No hace falta escribirlo, pero queda registrado quién la cerró."
		: "";
	return {
		components: [
			new Container()
				.setColor(CONFIRM_COLOR)
				.addComponents(
					new TextDisplay().setContent(
						`${notice.confirmTitle}${staffLine}\n${notice.confirmDetail}`,
					),
					new ActionRow<Button>().setComponents([
						new Button()
							.setCustomId(CUSTOM_IDS.threadCloseConfirm(kind, authorId))
							.setLabel("Cerrar")
							.setStyle(ButtonStyle.Danger),
						new Button()
							.setCustomId(CUSTOM_IDS.threadCloseCancel)
							.setLabel("Cancelar")
							.setStyle(ButtonStyle.Secondary),
					]),
				),
		],
		flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
	};
}

export function buildStatus(title: string, detail?: string, options: { ephemeral?: boolean } = {}) {
	return {
		components: [
			new Container()
				.setColor(CONFIRM_COLOR)
				.addComponents(
					new TextDisplay().setContent(`**${title}**${detail ? `\n-# ${detail}` : ""}`),
				),
		],
		flags: MessageFlags.IsComponentsV2 | (options.ephemeral ? MessageFlags.Ephemeral : 0),
	};
}
