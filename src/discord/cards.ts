import {
	ActionRow,
	Button,
	Container,
	MediaGallery,
	MediaGalleryItem,
	Section,
	Separator,
	TextDisplay,
	Thumbnail,
} from "seyfert";
import { ButtonStyle, ComponentType, MessageFlags, Spacing } from "seyfert/lib/types";
import { CONFIG, MOD_ACTION_LABELS } from "@/config";
import type { MessageInfo } from "@/core/ports";
import type { ModActionType } from "@/core/types";
import type { SecretFinding, SecretNotice } from "@/services/secretGuardService";
import { formatDurationForModEmbed } from "@/utils/duration";
import type { SystemStats } from "@/utils/system";
import { CUSTOM_IDS } from "./customIds";
import { type EmojiName, emoji } from "./emojis";

export const COLORS = {
	green: 0x2ecc71,
	red: 0xe74c3c,
	blurple: 0x5865f2,
	orange: 0xe67e22,
	gold: 0xf1c40f,
	amber: 0xffa500,
	grey: 0x95a5a6,
	purple: 0x9b59b6,
} as const;

/** Mensaje en Components V2, listo para `write`, `editOrReply` o la API. */
export interface Card {
	components: Array<Container | ActionRow<Button>>;
	flags: number;
}

type Line = string | false | null | undefined;

const MAX_TEXT = 1000;

function truncate(value: string, max = MAX_TEXT): string {
	return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

// Solo descarta false/null/undefined: las cadenas vacías quedan como línea en blanco.
const present = (line: Line): line is string =>
	line !== false && line !== null && line !== undefined;
const join = (lines: readonly Line[], separator = "\n") => lines.filter(present).join(separator);

/**
 * `**Etiqueta:** valor` en una línea. Sin emoji a propósito: los íconos van
 * solo en el título y como marcador de elementos de una lista, para que las
 * tarjetas no se vean recargadas.
 */
export function field(label: string, value: string): string {
	return `**${label}:** ${value}`;
}

/** Bloque citado, para textos escritos por usuarios (razones, mensajes). */
export function quote(text: string, max = MAX_TEXT): string {
	return truncate(text, max)
		.split("\n")
		.map((line) => `> ${line}`)
		.join("\n");
}

export function timestamp(date: Date | number = new Date(), style: "f" | "R" | "d" = "f"): string {
	const ms = typeof date === "number" ? date : date.getTime();
	return `<t:${Math.floor(ms / 1000)}:${style}>`;
}

export interface CardInput {
	color: number;
	title: string;
	icon?: EmojiName;
	/** Línea chica debajo del título. */
	subtitle?: string;
	body?: readonly Line[];
	/** Imagen a la derecha del título y el cuerpo (avatar, ícono). */
	thumbnail?: string;
	rows?: ReadonlyArray<ActionRow<Button>>;
	/** Se une con " · " debajo de un separador, en texto chico. */
	footer?: readonly Line[];
}

/** Contenedor base: título, cuerpo, miniatura opcional, botones y pie. */
export function card(input: CardInput): Card {
	const title = `### ${input.icon ? `${emoji(input.icon)} ` : ""}${input.title}`;
	const head = new TextDisplay().setContent(
		join([title, input.subtitle && `-# ${input.subtitle}`]),
	);
	const bodyText = join(input.body ?? []);
	const texts = bodyText ? [head, new TextDisplay().setContent(bodyText)] : [head];

	const container = new Container().setColor(input.color);
	if (input.thumbnail) {
		container.addComponents(
			new Section().addComponents(...texts).setAccessory(new Thumbnail().setMedia(input.thumbnail)),
		);
	} else {
		container.addComponents(...texts);
	}
	for (const row of input.rows ?? []) container.addComponents(row);

	const footer = (input.footer ?? []).filter((line): line is string => Boolean(line));
	if (footer.length > 0) {
		container.addComponents(
			new Separator().setDivider(true).setSpacing(Spacing.Small),
			new TextDisplay().setContent(`-# ${footer.join(" · ")}`),
		);
	}
	return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

const STATUS = {
	success: { color: COLORS.green, icon: "success" },
	error: { color: COLORS.red, icon: "error" },
	info: { color: COLORS.blurple, icon: "info" },
} as const satisfies Record<string, { color: number; icon: EmojiName }>;

/** Respuesta corta: título en negrita y detalle en texto chico. */
export function status(kind: keyof typeof STATUS, title: string, detail?: string): Card {
	const { color, icon } = STATUS[kind];
	return {
		components: [
			new Container().setColor(color).addComponents(
				new TextDisplay().setContent(
					join([
						`**${emoji(icon)} ${title}**`,
						detail
							?.split("\n")
							.filter((line) => line.trim())
							.map((line) => `-# ${line}`)
							.join("\n"),
					]),
				),
			),
		],
		flags: MessageFlags.IsComponentsV2,
	};
}

export const ephemeral = (c: Card): Card => ({ ...c, flags: c.flags | MessageFlags.Ephemeral });

/** Agrega filas de botones dentro del contenedor principal. */
export function withRows(c: Card, ...rows: Array<ActionRow<Button>>): Card {
	const [first, ...rest] = c.components;
	if (first instanceof Container) first.addComponents(...rows);
	return { ...c, components: [first as Container, ...rest] };
}

/**
 * Para editar un mensaje que pudo crearse con embeds: Discord exige vaciar
 * `content` y `embeds` al activar Components V2 en una edición.
 */
export function forEdit(c: Card): Card & { content: null; embeds: [] } {
	return { ...c, content: null, embeds: [] };
}

// ── Generales ─────────────────────────────────────────────────────────────

export function successCard(title: string, detail?: string): Card {
	return status("success", title, detail);
}

export function errorCard(title: string, detail?: string): Card {
	return status("error", title, detail);
}

export function noPermissionsCard(): Card {
	return errorCard("Acceso denegado", "No tienes permisos suficientes para usar esto.");
}

export function pingCard(latency: number): Card {
	return card({
		color: COLORS.green,
		icon: "ping",
		title: "Pong",
		body: [`La latencia del bot es de **${latency} ms**.`],
	});
}

export function rateLimitCard(actionType: ModActionType, limit: number): Card {
	return errorCard(
		"Llegaste a tu límite",
		`Ya usaste tus ${limit} ${actionType} permitidos. Pídele a un admin si hace falta otro.`,
	);
}

export function suggestionCard(
	input: { username: string; avatarUrl?: string },
	suggestion: string,
): Card {
	return card({
		color: COLORS.blurple,
		icon: "idea",
		title: "Nueva sugerencia",
		subtitle: `De ${input.username}`,
		body: [quote(suggestion, 3000)],
		thumbnail: input.avatarUrl,
		footer: ["Vota a favor o en contra", timestamp()],
	});
}

// ── Empleos ───────────────────────────────────────────────────────────────

export interface JobOfferInput {
	title: string;
	description: string;
	requirements: string;
	salary?: string | null;
	contact: string;
	authorName: string;
	authorIcon?: string;
}

export function jobOfferCard(data: JobOfferInput): Card {
	return card({
		color: COLORS.blurple,
		icon: "job",
		title: truncate(data.title, 200),
		subtitle: `Publicada por ${data.authorName}`,
		thumbnail: data.authorIcon,
		body: [
			quote(data.description),
			"",
			`**Requisitos**`,
			quote(data.requirements),
			"",
			field("Salario", truncate(data.salary || "A convenir", 200)),
			field("Contacto", truncate(data.contact, 200)),
		],
		footer: ["Revisa bien la oferta antes de postularte. Nunca pagues para postularte."],
	});
}

export function jobVerificationCard(data: JobOfferInput & { authorId: string }): Card {
	return card({
		color: COLORS.orange,
		icon: "job",
		title: "Oferta para revisar",
		subtitle: `De ${data.authorName} (<@${data.authorId}>)`,
		thumbnail: data.authorIcon,
		body: [
			`**${truncate(data.title, 200)}**`,
			quote(data.description),
			"",
			`**Requisitos**`,
			quote(data.requirements),
			"",
			field("Salario", truncate(data.salary || "No especificado", 200)),
			field("Contacto", truncate(data.contact, 200)),
		],
		footer: [`ID ${data.authorId}`, timestamp()],
	});
}

export function jobApprovedCard(userId: string, points: number, promoted: boolean): Card {
	return card({
		color: COLORS.green,
		icon: "success",
		title: "Oferta aprobada",
		body: [
			`La oferta de <@${userId}> ya está publicada.`,
			field("Reputación de empleos", `**${points}**`),
			promoted && `Ahora es **Reclutador Prioritario**.`,
		],
		footer: [timestamp()],
	});
}

export function jobRejectedCard(userId: string): Card {
	return card({
		color: COLORS.red,
		icon: "error",
		title: "Oferta rechazada",
		body: [`El staff rechazó la oferta de <@${userId}>.`],
		footer: [timestamp()],
	});
}

// ── Foros ─────────────────────────────────────────────────────────────────

export function postMoveVoteCard(data: {
	targetForumId: string;
	reason: string;
	initiatorId: string;
	votes: number;
	requiredVotes: number;
}): Card {
	return card({
		color: COLORS.orange,
		icon: "vote",
		title: "¿Mover este post?",
		body: [
			`<@${data.initiatorId}> propone moverlo a <#${data.targetForumId}>.`,
			`**Motivo**`,
			quote(data.reason),
			field("Votos", `**${data.votes}** de ${data.requiredVotes}`),
		],
		footer: ["El autor del post puede aprobarlo con un solo voto"],
	});
}

export function postMovedCard(data: {
	sourceForumId: string;
	movedById: string;
	reason: string;
	/** Texto original del post; va arriba, como el mensaje principal. */
	content?: string;
}): Card {
	const moved = `Movido desde <#${data.sourceForumId}> por <@${data.movedById}>`;
	if (data.content?.trim()) {
		const container = new Container()
			.setColor(COLORS.blurple)
			.addComponents(
				new TextDisplay().setContent(truncate(data.content, 3000)),
				new Separator().setDivider(true).setSpacing(Spacing.Small),
				new TextDisplay().setContent(`-# ${moved} · ${truncate(data.reason, 200)}`),
			);
		return { components: [container], flags: MessageFlags.IsComponentsV2 };
	}
	return card({
		color: COLORS.blurple,
		icon: "move",
		title: "Post movido",
		body: [moved, `**Motivo**`, quote(data.reason)],
	});
}

export function forumThreadCard(data: {
	title: string;
	threadId: string;
	ownerId: string;
	guildId: string;
	forumName: string;
}): Card {
	return card({
		color: COLORS.blurple,
		icon: "forum",
		title: `Nueva duda en ${data.forumName}`,
		body: [
			`<@${data.ownerId}> preguntó:`,
			`**[${truncate(data.title, 200)}](https://discord.com/channels/${data.guildId}/${data.threadId})**`,
		],
	});
}

export function forumPostDeletedCard(data: {
	title: string;
	forumName: string;
	authorId: string | null;
}): Card {
	return card({
		color: COLORS.red,
		icon: "trash",
		title: "Post de foro eliminado",
		subtitle: "Se borró el mensaje inicial y el hilo",
		body: [
			field("Título", truncate(data.title, 200)),
			field("Foro", truncate(data.forumName, 100)),
			field("Autor", data.authorId ? `<@${data.authorId}>` : "Desconocido"),
		],
		footer: [timestamp()],
	});
}

export function threadClosedCard(data: {
	title: string;
	threadId: string;
	threadName: string;
	authorId: string;
	closedById: string;
	byStaff: boolean;
}): Card {
	return card({
		color: data.byStaff ? COLORS.orange : COLORS.grey,
		icon: "lock",
		title: data.title,
		body: [
			field("Hilo", `<#${data.threadId}> (${truncate(data.threadName, 100)})`),
			field("Autor", `<@${data.authorId}>`),
			field("Cerrado por", `<@${data.closedById}> (${data.byStaff ? "staff" : "autor"})`),
		],
		footer: [`ID autor ${data.authorId}`, timestamp()],
	});
}

export function adRepostDMCard(data: {
	channelId: string;
	windowDays: number;
	retryTimestamp: number;
}): Card {
	return card({
		color: COLORS.red,
		icon: "trash",
		title: "Borramos una publicación repetida",
		body: [
			`Tu publicación en <#${data.channelId}> se repitió dentro de los últimos ${data.windowDays} días.`,
			`Podrás volver a publicarla <t:${data.retryTimestamp}:R>.`,
		],
		footer: ["Si crees que fue un error, escríbele al staff"],
	});
}

// ── Reportes ──────────────────────────────────────────────────────────────

export interface ReportInput {
	reporterId: string;
	reporterTag: string;
	reportedUserId: string;
	reportedTag?: string;
	reason: string;
	evidence?: string;
	messageUrl?: string;
	messageExcerpt?: string;
}

export function reportCard(data: ReportInput): Card {
	return card({
		color: COLORS.orange,
		icon: "report",
		title: "Nuevo reporte",
		body: [
			field(
				"Reportado",
				data.reportedTag
					? `${data.reportedTag} (<@${data.reportedUserId}>)`
					: `<@${data.reportedUserId}>`,
			),
			`**Motivo**`,
			quote(data.reason),
			data.evidence && `**Prueba**`,
			data.evidence && quote(data.evidence),
			data.messageUrl && field("Mensaje", `[Ver mensaje](${data.messageUrl})`),
			data.messageExcerpt && quote(data.messageExcerpt, 300),
		],
		footer: [
			`Reportó ${data.reporterTag} (<@${data.reporterId}>)`,
			`ID ${data.reportedUserId}`,
			timestamp(),
		],
	});
}

// ── Moderación ────────────────────────────────────────────────────────────

const MOD_STYLE: Record<ModActionType, { color: number; icon: EmojiName }> = {
	ban: { color: COLORS.red, icon: "ban" },
	kick: { color: COLORS.orange, icon: "kick" },
	mute: { color: COLORS.gold, icon: "mute" },
	warn: { color: COLORS.amber, icon: "warn" },
	restrict: { color: COLORS.purple, icon: "restrict" },
};

export function modActionCard(data: {
	caseId: number;
	type: ModActionType;
	targetUserId: string;
	targetTag: string;
	moderatorId: string;
	moderatorTag: string;
	reason: string;
	duration?: number;
	extra?: string;
	targetAvatar?: string;
}): Card {
	const style = MOD_STYLE[data.type];
	return card({
		color: style.color,
		icon: style.icon,
		title: `${MOD_ACTION_LABELS[data.type]} · Caso #${data.caseId}`,
		thumbnail: data.targetAvatar,
		body: [
			field("Usuario", `${data.targetTag} (<@${data.targetUserId}>)`),
			data.duration ? field("Duración", formatDurationForModEmbed(data.duration)) : null,
			data.extra && field("Detalles", truncate(data.extra, 300)),
			`**Razón**`,
			quote(data.reason),
		],
		footer: [`Moderador: ${data.moderatorTag} (<@${data.moderatorId}>)`, timestamp()],
	});
}

export function warnDMCard(data: {
	guildName: string;
	reason: string;
	caseId: number;
	moderatorTag: string;
}): Card {
	return card({
		color: COLORS.amber,
		icon: "warn",
		title: "Recibiste una advertencia",
		subtitle: `En ${data.guildName}`,
		body: [`**Razón**`, quote(data.reason)],
		footer: [
			`Caso #${data.caseId}`,
			`Moderador: ${data.moderatorTag}`,
			"Si crees que es un error, escríbele al staff",
		],
	});
}

export function casesCard(data: {
	targetTag: string;
	targetId: string;
	totalCases: number;
	page: number;
	totalPages: number;
	cases: Array<{
		id: number;
		type: ModActionType;
		reason: string;
		moderatorId: string;
		createdAt: Date;
	}>;
}): Card {
	const body =
		data.cases.length === 0
			? ["Este usuario no tiene casos."]
			: data.cases.map(
					(item) =>
						`${emoji(MOD_STYLE[item.type].icon)} **#${item.id}** · ${MOD_ACTION_LABELS[item.type]} · ${timestamp(item.createdAt, "R")}\n-# ${truncate(item.reason, 80)} · <@${item.moderatorId}>`,
				);
	return card({
		color: COLORS.blurple,
		icon: "case",
		title: `Historial de ${data.targetTag}`,
		subtitle: `${data.totalCases} casos`,
		body,
		footer: [`Página ${data.page} de ${data.totalPages}`, `ID ${data.targetId}`],
	});
}

function bar(value: number, max: number): string {
	const filled = Math.round((value / Math.max(1, max)) * 10);
	return `\`${"█".repeat(filled)}${"░".repeat(10 - filled)}\``;
}

export function modStatsCard(data: {
	period: string;
	guildName: string;
	stats: Array<{ type: ModActionType; total: number }>;
}): Card {
	const max = Math.max(1, ...data.stats.map((item) => Number(item.total)));
	const total = data.stats.reduce((sum, item) => sum + Number(item.total), 0);
	return card({
		color: COLORS.blurple,
		icon: "chart",
		title: "Estadísticas de moderación",
		subtitle: `${data.period} · ${data.guildName}`,
		body:
			data.stats.length === 0
				? ["Sin sanciones en este periodo."]
				: [
						...data.stats.map(
							(item) =>
								`${emoji(MOD_STYLE[item.type].icon)} ${bar(Number(item.total), max)} **${item.total}** ${MOD_ACTION_LABELS[item.type]}`,
						),
						"",
						`**Total:** ${total}`,
					],
	});
}

export function modTopCard(data: {
	period: string;
	moderators: Array<{
		moderatorId: string;
		total: number;
		bans: number;
		kicks: number;
		mutes: number;
		warns: number;
		restricts: number;
	}>;
}): Card {
	const medals = ["🥇", "🥈", "🥉"];
	const body =
		data.moderators.length === 0
			? ["Sin datos en este periodo."]
			: data.moderators.map((item, index) => {
					const parts = [
						item.bans && `${item.bans} ban`,
						item.kicks && `${item.kicks} kick`,
						item.mutes && `${item.mutes} mute`,
						item.warns && `${item.warns} warn`,
						item.restricts && `${item.restricts} restrict`,
					].filter(Boolean);
					return `${medals[index] ?? `**${index + 1}.**`} <@${item.moderatorId}> · **${item.total}**${parts.length ? `\n-# ${parts.join(" · ")}` : ""}`;
				});
	return card({
		color: COLORS.gold,
		icon: "trophy",
		title: "Top de moderadores",
		subtitle: data.period,
		body,
	});
}

export function voiceRestrictDMCard(guildName: string): Card {
	return card({
		color: COLORS.blurple,
		icon: "voicemute",
		title: `¡Te damos la bienvenida a ${guildName}!`,
		body: [
			"Para cuidar la comunidad, durante las primeras **6 horas** no vas a poder entrar a los canales de voz. Después se habilita solo.",
		],
		footer: ["Si tienes dudas, escríbele al staff"],
	});
}

export function voiceUnrestrictDMCard(guildName: string): Card {
	return card({
		color: COLORS.green,
		icon: "success",
		title: "Ya puedes entrar a los canales de voz",
		body: [`Se cumplieron las 6 horas en **${guildName}**.`],
	});
}

// ── Miembros e invitaciones ───────────────────────────────────────────────

export function memberJoinCard(data: {
	userId: string;
	username: string;
	avatarUrl?: string;
	inviteCode: string | null;
	inviterId: string | null;
	inviteUses: number | null;
	inviteMaxUses: number | null;
	inviteMaxAge: number | null;
	inviteCreatedAt: Date | null;
	inviterStats: { totalInvites: number; currentMembers: number } | null;
}): Card {
	const uses =
		data.inviteUses === null
			? "—"
			: data.inviteMaxUses === 0
				? `${data.inviteUses} de ∞`
				: `${data.inviteUses} de ${data.inviteMaxUses ?? "—"}`;
	const expires =
		data.inviteMaxAge === 0
			? "nunca"
			: data.inviteCreatedAt && data.inviteMaxAge
				? timestamp(data.inviteCreatedAt.getTime() + data.inviteMaxAge * 1000, "R")
				: "—";
	const invitedBy = data.inviterId
		? `<@${data.inviterId}> con \`${data.inviteCode ?? "?"}\``
		: data.inviteCode
			? `\`${data.inviteCode}\``
			: "Desconocida";
	return card({
		color: COLORS.blurple,
		icon: "invite",
		title: `${data.username} entró al servidor`,
		subtitle: `<@${data.userId}>`,
		thumbnail: data.avatarUrl,
		body: [
			field("Invitación", invitedBy),
			field("Usos", uses),
			field("Vence", expires),
			data.inviterStats &&
				field(
					"Invitó",
					`**${data.inviterStats.totalInvites}** en total, **${data.inviterStats.currentMembers}** siguen`,
				),
		],
		footer: [`ID ${data.userId}`, timestamp()],
	});
}

export function invitesCard(data: {
	username: string;
	invites: Array<{ code: string; uses: number }>;
	joins: Array<{ inviteCode: string; userId: string }>;
}): Card {
	const lines = data.invites.slice(0, 12).map((invite) => {
		const all = data.joins.filter((join) => join.inviteCode === invite.code);
		const shown = all.slice(0, 5).map((join) => `<@${join.userId}>`);
		const extra = all.length - shown.length;
		return `\`${invite.code}\` · **${invite.uses}** usos${
			shown.length
				? `\n-# ${shown.join(", ")}${extra > 0 ? ` y ${extra} más` : ""}`
				: "\n-# Nadie entró todavía"
		}`;
	});
	return card({
		color: COLORS.blurple,
		icon: "invite",
		title: `Invitaciones de ${data.username}`,
		body: lines.length ? lines : ["No tiene invitaciones registradas."],
		footer: [`${data.invites.length} invitaciones`, `${data.joins.length} ingresos registrados`],
	});
}

// ── Reputación ────────────────────────────────────────────────────────────

export const REP_HELPERS_LABEL = "Posibles ayudantes";

export function repNotificationCard(data: {
	giverId: string;
	giverName: string;
	receivers: Array<{ id: string; name: string }>;
	messageUrl: string;
	channelId: string;
	thanksContent: string;
	referencedContent: string | null;
	/** Índices ya aprobados y quién los aprobó. */
	approved?: ReadonlyMap<number, string>;
}): Card {
	const helpers = data.receivers.map((receiver, index) => {
		const line = `**${index + 1}.** <@${receiver.id}> (${receiver.name})`;
		const by = data.approved?.get(index);
		return by ? `~~${line}~~ ${emoji("success")} rep de <@${by}>` : line;
	});
	return card({
		color: COLORS.blurple,
		icon: "rep",
		title: "Alguien agradeció una ayuda",
		body: [
			field("Ayudado", `<@${data.giverId}> en <#${data.channelId}>`),
			field("Mensaje", `[Ver mensaje](${data.messageUrl})`),
			quote(data.thanksContent, 300),
			data.referencedContent && `-# Respondía a:\n${quote(data.referencedContent, 200)}`,
			"",
			`**${REP_HELPERS_LABEL}**`,
			...helpers,
		],
		footer: ["Elige quién ayudó de verdad", timestamp()],
	});
}

export interface RawComponent {
	type: number;
	content?: string;
	components?: RawComponent[];
	[key: string]: unknown;
}

/**
 * Tacha al ayudante aprobado en una notificación de rep ya enviada y cambia
 * su fila de botones por `row`. Trabaja sobre el JSON del mensaje porque los
 * datos originales (texto del agradecimiento) no se guardan.
 */
export function markRepHelperApproved(
	components: readonly RawComponent[],
	index: number,
	approverId: string,
	row: RawComponent,
): RawComponent[] {
	const prefix = `**${index + 1}.** `;
	const visit = (component: RawComponent): RawComponent => {
		if (component.type === ComponentType.ActionRow) return row;
		let next = component;
		if (
			component.type === ComponentType.TextDisplay &&
			component.content?.includes(REP_HELPERS_LABEL)
		) {
			next = {
				...component,
				content: component.content
					.split("\n")
					.map((line) =>
						line.startsWith(prefix)
							? `~~${line}~~ ${emoji("success")} rep de <@${approverId}>`
							: line,
					)
					.join("\n"),
			};
		}
		return next.components ? { ...next, components: next.components.map(visit) } : next;
	};
	return components.map(visit);
}

export function repStatsCard(data: {
	userId: string;
	username: string;
	avatarUrl?: string;
	points: number;
	currentTier: { minPoints: number; roleId: string } | null;
	nextTier: { minPoints: number; roleId: string } | null;
}): Card {
	const current = data.currentTier
		? `<@&${data.currentTier.roleId}>`
		: CONFIG.ROLES.NOVATO
			? `<@&${CONFIG.ROLES.NOVATO}>`
			: "Sin rango todavía";
	const progress = data.nextTier
		? `${bar(data.points, data.nextTier.minPoints)} ${data.points} de ${data.nextTier.minPoints} para <@&${data.nextTier.roleId}>`
		: "Llegó al rango máximo";
	return card({
		color: COLORS.blurple,
		icon: "rep",
		title: `Reputación de ${data.username}`,
		thumbnail: data.avatarUrl,
		body: [
			field("Puntos", `**${data.points}**`),
			field("Rango", current),
			field("Progreso", progress),
		],
		footer: [`ID ${data.userId}`],
	});
}

export function repRoleUpCard(data: { userId: string; roleNames: string[]; points: number }): Card {
	return card({
		color: COLORS.gold,
		icon: "repup",
		title: "¡Subiste de rango!",
		body: [
			`<@${data.userId}> llegó a **${data.roleNames.join(", ")}** con **${data.points}** de reputación. ¡Felicidades!`,
		],
	});
}

export function repRoleDownCard(data: {
	userId: string;
	roleNames: string[];
	points: number;
}): Card {
	return card({
		color: COLORS.red,
		icon: "repdown",
		title: "Bajaste de rango",
		body: [
			`<@${data.userId}> dejó **${data.roleNames.join(", ")}** y ahora tiene **${data.points}** de reputación.`,
		],
	});
}

function ranking(
	users: Array<{ userId: string; points: number }>,
	medals: readonly string[],
): string[] {
	return users.map(
		(user, index) =>
			`${medals[index] ?? `**${index + 1}.**`} <@${user.userId}> · **${user.points}** pts`,
	);
}

export function repTopCard(data: { users: Array<{ userId: string; points: number }> }): Card {
	return card({
		color: COLORS.gold,
		icon: "trophy",
		title: "Top de reputación",
		body: data.users.length ? ranking(data.users, ["🥇", "🥈", "🥉"]) : ["Sin datos todavía."],
	});
}

export function topNegativeCard(data: {
	period: string;
	users: Array<{ userId: string; points: number }>;
}): Card {
	return card({
		color: COLORS.red,
		icon: "skull",
		title: "Top de reputación negativa",
		subtitle: data.period,
		body: data.users.length
			? ranking(data.users, ["😈", "👿", "💀"])
			: ["Sin datos en este periodo."],
	});
}

export function repLogCard(data: {
	giverId: string;
	giverName: string;
	receiverId: string;
	receiverName: string;
	points: number;
	newRoles: string[];
	/** Puntos dados (negativo si se quitaron). Por defecto 1. */
	amount?: number;
	reason?: string;
}): Card {
	const amount = data.amount ?? 1;
	const removed = amount < 0;
	const count = Math.abs(amount);
	const plural = count === 1 ? "" : "s";
	return card({
		color: removed ? COLORS.red : COLORS.green,
		icon: removed ? "repdown" : "repup",
		title: `${count} punto${plural} de reputación ${removed ? "quitado" : "otorgado"}${plural}`,
		body: [
			field(
				removed ? "Usuario" : data.reason === "reto" ? "Participante" : "Ayudante",
				`<@${data.receiverId}> (${data.receiverName})`,
			),
			field("Total", `**${data.points}**`),
			data.newRoles.length > 0 &&
				field("Nuevo rango", data.newRoles.map((role) => `<@&${role}>`).join(", ")),
			data.reason === "reto" && field("Motivo", "reto"),
		],
		footer: [
			`${removed ? "Quitado" : "Otorgado"} por ${data.giverName} (<@${data.giverId}>)`,
			timestamp(),
		],
	});
}

// ── Sistema ───────────────────────────────────────────────────────────────

export function systemStatsCard(
	stats: SystemStats,
	formatBytes: (bytes: number) => string,
	formatUptime: (seconds: number) => string,
): Card {
	return card({
		color: COLORS.blurple,
		icon: "server",
		title: "Estado del sistema",
		subtitle: `${stats.os.distro} ${stats.os.release} · encendido hace ${formatUptime(stats.os.uptime)}`,
		body: [
			field(
				"CPU",
				`${stats.cpu.brand} · ${stats.cpu.cores} núcleos\n${bar(stats.cpu.load, 100)} ${stats.cpu.load.toFixed(1)}% · ${stats.cpu.speed.toFixed(2)} GHz`,
			),
			field(
				"RAM",
				`${formatBytes(stats.mem.used)} de ${formatBytes(stats.mem.total)}\n${bar(stats.mem.usedPercent, 100)} ${stats.mem.usedPercent.toFixed(1)}%`,
			),
			...stats.disk
				.slice(0, 3)
				.map((disk) =>
					field(
						`Disco ${disk.mount}`,
						`${formatBytes(disk.used)} de ${formatBytes(disk.size)}\n${bar(disk.use, 100)} ${disk.use.toFixed(1)}%`,
					),
				),
		],
		footer: [timestamp()],
	});
}

// ── Claves expuestas ──────────────────────────────────────────────────────

const labels = (findings: readonly SecretFinding[]) => [...new Set(findings.map((f) => f.label))];

/**
 * Aviso al autor. Sencillo a propósito: no nombra servicios ni pone enlaces,
 * porque no siempre se sabe de qué servicio es cada clave.
 */
export function secretLeakDMCard(data: {
	channelId: string;
	findings: readonly SecretFinding[];
}): Card {
	const values = data.findings
		.slice(0, 10)
		.map((f) => `- \`${f.masked}\`${f.source ? ` en \`${f.source}\`` : ""}`);
	return card({
		color: COLORS.red,
		icon: "key",
		title: "Revoca tus claves ahora",
		body: [
			`Compartiste claves o tokens en <#${data.channelId}>. Ya borré el mensaje, pero alguien pudo copiarlos antes. **Revócalos y crea otros.**`,
			"",
			...values,
			data.findings.length > 10 && `- y ${data.findings.length - 10} más`,
		],
		footer: [
			"Si tienes que pasarle una clave a alguien, mándasela por MD y solo si confías en esa persona.",
		],
	});
}

export function secretLeakNoticeCard(userId: string): Card {
	return card({
		color: COLORS.red,
		icon: "key",
		title: "Borré un mensaje con claves a la vista",
		body: [`<@${userId}>, revoca las claves o tokens que pegaste. Alguien pudo copiarlos.`],
		footer: ["Este aviso se borra en 20 segundos"],
	});
}

const NOTICE_LABEL: Record<SecretNotice, string> = {
	dm: "por MD",
	channel: "en el canal (tiene los MD cerrados)",
	none: "no se pudo avisar",
};

export function secretLeakLogCard(data: {
	userId: string;
	userTag: string;
	channelId: string;
	findings: readonly SecretFinding[];
	notice: SecretNotice;
}): Card {
	const files = [...new Set(data.findings.map((f) => f.source).filter(Boolean))];
	return card({
		color: COLORS.orange,
		icon: "key",
		title: "Mensaje con claves borrado",
		body: [
			field("Usuario", `${data.userTag} (<@${data.userId}>)`),
			field("Canal", `<#${data.channelId}>`),
			field("Encontrado", labels(data.findings).join(", ")),
			files.length > 0 && field("Archivos", files.map((name) => `\`${name}\``).join(", ")),
			field("Aviso", NOTICE_LABEL[data.notice]),
		],
		footer: ["Los valores no se guardan ni se muestran", timestamp()],
	});
}

// ── Anti-estafas ──────────────────────────────────────────────────────────

/**
 * MD al que mandó un enlace de estafa. El botón para apelar va al lado del
 * texto que lo explica, como accesorio de una sección.
 */
export function scamDMCard(data: {
	guildId: string;
	guildName: string;
	caseId: number;
	days: number;
	detail: string;
}): Card {
	const container = new Container()
		.setColor(COLORS.red)
		.addComponents(
			new TextDisplay().setContent(
				`### ${emoji("mute")} Te silenciamos ${data.days} días en ${data.guildName}`,
			),
			new TextDisplay().setContent(
				join([
					`Tu cuenta mandó un enlace de estafa (${data.detail}) y borramos el mensaje.`,
					"Lo más probable es que alguien haya entrado a tu cuenta. **Cambia tu contraseña, cierra sesión en todos los dispositivos y activa la verificación en dos pasos.**",
				]),
			),
			new Section()
				.addComponents(
					new TextDisplay().setContent("Si fue un error, apela y un moderador revisará tu caso."),
				)
				.setAccessory(
					new Button()
						.setCustomId(CUSTOM_IDS.scamAppeal(data.guildId, data.caseId))
						.setLabel("Apelar")
						.setStyle(ButtonStyle.Primary),
				),
			new Separator().setDivider(true).setSpacing(Spacing.Small),
			new TextDisplay().setContent(`-# Caso #${data.caseId}`),
		);
	return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

/** Aviso al staff de un mensaje sospechoso, para que decida. */
export function scamSuspectCard(data: {
	guildId: string;
	channelId: string;
	messageId: string;
	userId: string;
	userTag: string;
	content: string;
	reasons: string[];
}): Card {
	const url = `https://discord.com/channels/${data.guildId}/${data.channelId}/${data.messageId}`;
	return card({
		color: COLORS.orange,
		icon: "report",
		title: "Mensaje sospechoso",
		body: [
			field("Autor", `${data.userTag} (<@${data.userId}>)`),
			field("Canal", `<#${data.channelId}> · [Ir al mensaje](${url})`),
			"",
			"**Por qué**",
			...data.reasons.slice(0, 6).map((reason) => `- ${reason}`),
			"",
			"**Mensaje**",
			quote(data.content, 800),
		],
		rows: [
			new ActionRow<Button>().setComponents([
				new Button()
					.setCustomId(CUSTOM_IDS.scamSuspectDelete(data.channelId, data.messageId, data.userId))
					.setLabel("Borrar y silenciar")
					.setStyle(ButtonStyle.Danger),
				new Button()
					.setCustomId(CUSTOM_IDS.scamSuspectIgnore(data.channelId, data.messageId, data.userId))
					.setLabel("Ignorar")
					.setStyle(ButtonStyle.Secondary),
			]),
		],
		footer: ["Borrar silencia 7 días al autor y le avisa para que pueda apelar", timestamp()],
	});
}

/** MD cuando el bot borró un enlace de estafa pero no pudo silenciar al autor. */
export function scamWarningDMCard(data: { guildName: string; detail: string }): Card {
	return card({
		color: COLORS.red,
		icon: "trash",
		title: "Borramos un enlace de estafa de tu cuenta",
		body: [
			`Tu cuenta mandó un enlace de estafa (${data.detail}) en ${data.guildName} y borramos el mensaje.`,
			"Lo más probable es que alguien haya entrado a tu cuenta. **Cambia tu contraseña, cierra sesión en todos los dispositivos y activa la verificación en dos pasos.**",
		],
	});
}

/**
 * Aviso a moderación cuando se borró un enlace de estafa de alguien que el
 * bot no puede silenciar (dueño, administradores o un rol más alto).
 */
export function scamUnmutedCard(data: {
	userId: string;
	userTag: string;
	channelId: string;
	detail: string;
}): Card {
	return card({
		color: COLORS.orange,
		icon: "trash",
		title: "Borré un enlace de estafa",
		body: [
			field("Autor", `${data.userTag} (<@${data.userId}>)`),
			field("Canal", `<#${data.channelId}>`),
			field("Enlace", `\`${data.detail}\``),
		],
		footer: [
			"No lo pude silenciar: tiene más permisos que el bot. Revisa si le robaron la cuenta",
			timestamp(),
		],
	});
}

/** Apelación de un silencio por estafa, para que la revise un moderador. */
export function appealReviewCard(data: {
	guildId: string;
	caseId: number;
	userId: string;
	userTag: string;
	appeal: string;
	caseReason: string;
	detail: string | null;
	createdAt: Date;
}): Card {
	return card({
		color: COLORS.blurple,
		icon: "vote",
		title: `Apelación · Caso #${data.caseId}`,
		body: [
			field("Usuario", `${data.userTag} (<@${data.userId}>)`),
			field("Sanción", `silencio desde ${timestamp(data.createdAt, "R")}`),
			field("Motivo", data.detail ? `${data.caseReason} (${data.detail})` : data.caseReason),
			"",
			"**Lo que dice**",
			quote(data.appeal, 1000),
		],
		rows: [
			new ActionRow<Button>().setComponents([
				new Button()
					.setCustomId(CUSTOM_IDS.scamAppealAccept(data.guildId, data.caseId, data.userId))
					.setLabel("Quitar silencio")
					.setStyle(ButtonStyle.Success),
				new Button()
					.setCustomId(CUSTOM_IDS.scamAppealReject(data.guildId, data.caseId, data.userId))
					.setLabel("Mantener")
					.setStyle(ButtonStyle.Secondary),
			]),
		],
		footer: [timestamp()],
	});
}

/** Respuesta al usuario cuando un moderador revisa su apelación. */
export function appealResultDMCard(data: {
	accepted: boolean;
	caseId: number;
	guildName: string;
	/** Lo que el moderador le quiso decir, si escribió algo. */
	response?: string;
}): Card {
	const response = data.response?.trim()
		? ["", "**Respuesta del moderador**", quote(data.response.trim(), 1000)]
		: [];
	return data.accepted
		? card({
				color: COLORS.green,
				icon: "success",
				title: "Te quitamos el silencio",
				body: [
					`Un moderador revisó tu apelación del caso #${data.caseId} en ${data.guildName} y la aceptó. Ya puedes volver a escribir.`,
					...response,
				],
			})
		: card({
				color: COLORS.red,
				icon: "error",
				title: "Tu apelación fue rechazada",
				body: [
					`Un moderador revisó tu apelación del caso #${data.caseId} en ${data.guildName} y el silencio sigue.`,
					...response,
				],
			});
}

/**
 * Cierra una tarjeta ya enviada: le quita los botones, cambia el color y
 * agrega una línea con lo que se decidió. Trabaja sobre el JSON del mensaje.
 */
export function closeCardJson(
	components: readonly RawComponent[],
	line: string,
	color: number,
	/** Texto que se agrega antes de la línea, por ejemplo la respuesta del moderador. */
	extra?: string,
): RawComponent[] {
	const strip = (component: RawComponent): RawComponent | null => {
		if (component.type === ComponentType.ActionRow) return null;
		if (!component.components) return component;
		return {
			...component,
			components: component.components.map(strip).filter((c): c is RawComponent => c !== null),
		};
	};
	return components
		.map(strip)
		.filter((c): c is RawComponent => c !== null)
		.map((component) =>
			component.type === ComponentType.Container
				? {
						...component,
						accent_color: color,
						components: [
							...(component.components ?? []),
							...(extra ? [{ type: ComponentType.TextDisplay, content: extra }] : []),
							{ type: ComponentType.TextDisplay, content: `-# ${line}` },
						],
					}
				: component,
		);
}

// ── Starboard ─────────────────────────────────────────────────────────────

const IMAGE = /\.(png|jpe?g|gif|webp|avif)$/i;

const starTier = (count: number) =>
	count >= 20 ? "✨" : count >= 10 ? "💫" : count >= 5 ? "🌟" : "⭐";

/**
 * Entrada del starboard: autor con su avatar, el texto, a qué respondía,
 * las imágenes en galería, el resto de archivos por nombre y un botón para
 * ir al mensaje. El emoji sube con las estrellas: ⭐ → 🌟 → 💫 → ✨.
 */
export function starboardCard(data: {
	count: number;
	guildId: string;
	message: MessageInfo;
}): Card {
	const { message } = data;
	const header = [
		`${starTier(data.count)} **${data.count}** · <@${message.authorId}> en <#${message.channelId}>`,
		message.reference &&
			`-# Respondiendo a **${message.reference.authorName}**: ${truncate(message.reference.content.replace(/\s+/g, " "), 120) || "(sin texto)"}`,
	];
	const text = message.content.trim() ? truncate(message.content, 3000) : "-# (sin texto)";
	const texts = [new TextDisplay().setContent(join(header)), new TextDisplay().setContent(text)];

	const container = new Container().setColor(COLORS.gold);
	container.addComponents(
		message.authorAvatar
			? new Section()
					.addComponents(...texts)
					.setAccessory(new Thumbnail().setMedia(message.authorAvatar))
			: (texts[0] as TextDisplay),
	);
	if (!message.authorAvatar) container.addComponents(texts[1] as TextDisplay);

	const isImage = (file: MessageInfo["attachments"][number]) =>
		file.contentType?.startsWith("image/") || IMAGE.test(file.filename);
	const images = message.attachments.filter(isImage).slice(0, 10);
	if (images.length > 0) {
		container.addComponents(
			new MediaGallery().addItems(
				...images.map((file) =>
					new MediaGalleryItem()
						.setMedia(file.url)
						.setSpoiler(file.filename.startsWith("SPOILER_")),
				),
			),
		);
	}
	const files = message.attachments.filter((file) => !isImage(file));
	if (files.length > 0) {
		container.addComponents(
			new TextDisplay().setContent(
				`-# Archivos: ${files.map((file) => `\`${file.filename}\``).join(", ")}`,
			),
		);
	}

	container.addComponents(
		new Separator().setDivider(true).setSpacing(Spacing.Small),
		new TextDisplay().setContent(
			`-# ${message.createdAt ? timestamp(message.createdAt) : ""}`.trim(),
		),
		new ActionRow<Button>().setComponents([
			new Button().setStyle(ButtonStyle.Link).setURL(message.url).setLabel("Ir al mensaje"),
		]),
	);
	return { components: [container], flags: MessageFlags.IsComponentsV2 };
}
