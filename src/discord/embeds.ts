import { Embed } from "seyfert";
import { CONFIG, MOD_ACTION_LABELS } from "@/config";
import type { ModActionType } from "@/core/types";
import { formatDurationForModEmbed } from "@/utils/duration";
import type { SystemStats } from "@/utils/system";

const COLORS = {
	green: 0x2ecc71,
	red: 0xe74c3c,
	blue: 0x3498db,
	blurple: 0x5865f2,
	orange: 0xe67e22,
	gold: 0xf1c40f,
	grey: 0x95a5a6,
	purple: 0x9b59b6,
} as const;

const MAX_FIELD = 1024;

function truncate(value: string, max = MAX_FIELD): string {
	return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export function successEmbed(title: string, description?: string): Embed {
	return new Embed().setTitle(title).setDescription(description).setColor(COLORS.green);
}

export function errorEmbed(title: string, description?: string): Embed {
	return new Embed().setTitle(title).setDescription(description).setColor(COLORS.red);
}

export function noPermissionsEmbed(): Embed {
	return errorEmbed("Acceso Denegado", "No tienes permisos suficientes.");
}

export function suggestionEmbed(
	input: { username: string; avatarUrl?: string },
	suggestion: string,
): Embed {
	return new Embed()
		.setTitle("Nueva sugerencia")
		.setDescription(suggestion)
		.setColor(COLORS.blurple)
		.setFooter({ text: `Vota a favor o en contra  •  ${new Date().toLocaleString("es")}` })
		.setAuthor({ name: input.username, iconUrl: input.avatarUrl });
}

export interface JobOfferInput {
	title: string;
	description: string;
	requirements: string;
	salary?: string | null;
	contact: string;
	authorName: string;
	authorIcon?: string;
}

export function jobOfferEmbed(data: JobOfferInput): Embed {
	return new Embed()
		.setTitle(`OFERTA: ${truncate(data.title, 240)}`)
		.setColor(COLORS.blue)
		.addFields(
			{ name: "Descripción", value: truncate(data.description) },
			{ name: "Requisitos", value: truncate(data.requirements) },
			{ name: "Salario", value: truncate(data.salary || "A convenir"), inline: true },
			{ name: "Contacto", value: truncate(data.contact), inline: true },
		)
		.setAuthor({ name: data.authorName, iconUrl: data.authorIcon })
		.setFooter({ text: "Asegúrate de revisar bien la oferta antes de postularte." })
		.setTimestamp();
}

export function jobVerificationEmbed(data: JobOfferInput & { authorId: string }): Embed {
	return new Embed()
		.setTitle("Solicitud de Publicación de Empleo")
		.setColor(COLORS.orange)
		.setAuthor({ name: data.authorName, iconUrl: data.authorIcon })
		.addFields(
			{ name: "Título", value: truncate(data.title) },
			{ name: "Salario", value: truncate(data.salary || "No especificado") },
			{ name: "Contacto", value: truncate(data.contact) },
			{ name: "Descripción", value: truncate(data.description) },
			{ name: "Requisitos", value: truncate(data.requirements) },
		)
		.setFooter({ text: `ID Usuario: ${data.authorId}` })
		.setTimestamp();
}

export function jobApprovedEmbed(userId: string, points: number, promoted: boolean): Embed {
	return new Embed()
		.setTitle("✅ Oferta Aprobada")
		.setColor(COLORS.green)
		.setDescription(
			`La oferta de <@${userId}> ha sido publicada.\nReputación actual: **${points}**${
				promoted ? "\n¡Usuario promovido a Reclutador Prioritario!" : ""
			}`,
		)
		.setTimestamp();
}

export function jobRejectedEmbed(userId: string): Embed {
	return new Embed()
		.setTitle("❌ Oferta Rechazada")
		.setColor(COLORS.red)
		.setDescription(`La oferta de <@${userId}> ha sido rechazada por el staff.`)
		.setTimestamp();
}

export function postMoveVoteEmbed(data: {
	targetForumId: string;
	reason: string;
	initiatorId: string;
	votes: number;
	requiredVotes: number;
}): Embed {
	return new Embed()
		.setTitle("Votación para mover este post")
		.setColor(COLORS.orange)
		.setDescription(`<@${data.initiatorId}> propone mover este post a <#${data.targetForumId}>.`)
		.addFields(
			{ name: "Motivo", value: truncate(data.reason) },
			{ name: "Votos a favor", value: `**${data.votes}** / ${data.requiredVotes}` },
		)
		.setFooter({ text: "El autor del post puede aprobar el traslado con un solo voto." })
		.setTimestamp();
}

export function postMovedEmbed(data: {
	sourceForumId: string;
	movedById: string;
	reason: string;
}): Embed {
	return new Embed()
		.setTitle("Post movido")
		.setColor(COLORS.blue)
		.setDescription(`Este post fue movido desde <#${data.sourceForumId}> por <@${data.movedById}>.`)
		.addFields({ name: "Motivo", value: truncate(data.reason) })
		.setTimestamp();
}

export function adRepostDMEmbed(data: {
	channelId: string;
	windowDays: number;
	retryTimestamp: number;
}): Embed {
	return new Embed()
		.setTitle("Publicación repetida eliminada")
		.setColor(COLORS.red)
		.setDescription(
			`Tu publicación en <#${data.channelId}> se repitió dentro de los últimos ${data.windowDays} días.\nPodrás volver a publicarla <t:${data.retryTimestamp}:R>.`,
		)
		.setFooter({ text: "Si crees que esto fue un error, contacta al staff." });
}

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

export function reportEmbed(data: ReportInput): Embed {
	const fields = [
		{
			name: "Usuario reportado",
			value: data.reportedTag
				? `${data.reportedTag} (<@${data.reportedUserId}>)`
				: `<@${data.reportedUserId}> (${data.reportedUserId})`,
		},
		{ name: "Motivo", value: truncate(data.reason) },
	];
	if (data.evidence) fields.push({ name: "Prueba", value: truncate(data.evidence) });
	if (data.messageUrl) {
		fields.push({
			name: "Mensaje reportado",
			value: `[Ver mensaje](${data.messageUrl})${
				data.messageExcerpt ? `\n> ${truncate(data.messageExcerpt, 300)}` : ""
			}`,
		});
	}
	fields.push({ name: "Reportado por", value: `${data.reporterTag} (<@${data.reporterId}>)` });

	return new Embed()
		.setTitle("Nuevo reporte")
		.setColor(COLORS.orange)
		.addFields(fields)
		.setFooter({ text: `ID reportado: ${data.reportedUserId}` })
		.setTimestamp();
}

export function pingEmbed(latency: number): Embed {
	return new Embed()
		.setTitle("**LATENCIA DEL BOT**")
		.setColor(COLORS.blue)
		.setDescription(`La latencia del bot es de ${latency}ms`)
		.setTimestamp();
}

export function forumThreadEmbed(data: {
	title: string;
	threadId: string;
	ownerId: string;
	guildId: string;
	forumName: string;
}): Embed {
	return new Embed()
		.setTitle(`Nueva duda en ${data.forumName}`)
		.setColor(COLORS.blue)
		.setDescription(`<@${data.ownerId}> publicó una duda:\n\n**${data.title}**`)
		.setURL(`https://discord.com/channels/${data.guildId}/${data.threadId}`)
		.setTimestamp();
}

export function forumPostDeletedEmbed(data: {
	title: string;
	forumName: string;
	authorId: string | null;
}): Embed {
	return new Embed()
		.setTitle("Post de foro eliminado")
		.setColor(COLORS.red)
		.setDescription("Se eliminó el mensaje inicial y el hilo asociado.")
		.addFields(
			{ name: "Título", value: truncate(data.title) },
			{ name: "Foro", value: truncate(data.forumName), inline: true },
			{ name: "Autor", value: data.authorId ? `<@${data.authorId}>` : "Desconocido", inline: true },
		)
		.setTimestamp();
}

export function threadClosedEmbed(data: {
	title: string;
	threadId: string;
	threadName: string;
	authorId: string;
	closedById: string;
	byStaff: boolean;
}): Embed {
	return new Embed()
		.setTitle(data.title)
		.setColor(data.byStaff ? COLORS.orange : COLORS.grey)
		.addFields(
			{ name: "Hilo", value: `<#${data.threadId}> (${truncate(data.threadName, 100)})` },
			{ name: "Autor del post", value: `<@${data.authorId}> (${data.authorId})`, inline: true },
			{
				name: "Cerrado por",
				value: `<@${data.closedById}> (${data.byStaff ? "staff" : "autor"})`,
				inline: true,
			},
		)
		.setTimestamp();
}

export function modActionEmbed(data: {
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
}): Embed {
	const color =
		data.type === "ban"
			? COLORS.red
			: data.type === "kick"
				? COLORS.orange
				: data.type === "mute"
					? COLORS.gold
					: data.type === "warn"
						? 0xffa500
						: COLORS.purple;
	const fields = [
		{ name: "Usuario", value: `${data.targetTag} (<@${data.targetUserId}>)` },
		{ name: "Razón", value: truncate(data.reason) },
	];
	if (data.duration) {
		fields.push({ name: "Duración", value: formatDurationForModEmbed(data.duration) });
	}
	fields.push({ name: "Moderado por", value: `${data.moderatorTag} (<@${data.moderatorId}>)` });
	if (data.extra) fields.push({ name: "Detalles", value: truncate(data.extra) });

	return new Embed()
		.setTitle(MOD_ACTION_LABELS[data.type])
		.setColor(color)
		.addFields(fields)
		.setFooter({ text: `Caso #${data.caseId}` })
		.setThumbnail(data.targetAvatar)
		.setTimestamp();
}

export function warnDMEmbed(data: {
	guildName: string;
	reason: string;
	caseId: number;
	moderatorTag: string;
}): Embed {
	return new Embed()
		.setTitle("Has recibido una advertencia")
		.setColor(0xffa500)
		.setDescription(`Has sido advertido en **${data.guildName}**.`)
		.addFields(
			{ name: "Razón", value: truncate(data.reason) },
			{ name: "Moderador", value: data.moderatorTag, inline: true },
			{ name: "Caso", value: `#${data.caseId}`, inline: true },
		)
		.setFooter({ text: "Si crees que esto fue un error, contacta al staff." })
		.setTimestamp();
}

export function casesEmbed(data: {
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
}): Embed {
	const description =
		data.cases.length === 0
			? "*Usuario sin casos.*"
			: data.cases
					.map(
						(item) =>
							`**#${item.id}** \`${item.type.toUpperCase()}\` — ${truncate(item.reason, 60)}\n↳ Mod: <@${item.moderatorId}> • <t:${Math.floor(item.createdAt.getTime() / 1000)}:R>`,
					)
					.join("\n\n");

	return new Embed()
		.setTitle(`Historial de ${data.targetTag}`)
		.setColor(COLORS.blue)
		.setDescription(description)
		.setFooter({
			text: `ID: ${data.targetId} • Total: ${data.totalCases} • Página ${data.page} de ${data.totalPages}`,
		})
		.setTimestamp();
}

export function rateLimitEmbed(actionType: ModActionType, limit: number): Embed {
	return new Embed()
		.setTitle("Límite alcanzado")
		.setColor(COLORS.red)
		.setDescription(`Has alcanzado tu límite para **${actionType}** (${limit} usos).`)
		.setTimestamp();
}

export function modStatsEmbed(data: {
	period: string;
	guildName: string;
	stats: Array<{ type: ModActionType; total: number }>;
}): Embed {
	const maxTotal = Math.max(1, ...data.stats.map((item) => Number(item.total)));
	const description =
		data.stats.length === 0
			? "*Sin sanciones.*"
			: data.stats
					.map((item) => {
						const total = Number(item.total);
						const filled = Math.round((total / maxTotal) * 10);
						return `**${item.type.toUpperCase()}** \`${"█".repeat(filled)}${"░".repeat(10 - filled)}\` ${total}`;
					})
					.join("\n");
	return new Embed()
		.setTitle(`Estadísticas de Moderación — ${data.period}`)
		.setColor(COLORS.blurple)
		.setDescription(description)
		.addFields(
			{
				name: "Total",
				value: String(data.stats.reduce((sum, item) => sum + Number(item.total), 0)),
				inline: true,
			},
			{ name: "Servidor", value: data.guildName, inline: true },
		)
		.setTimestamp();
}

export function modTopEmbed(data: {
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
}): Embed {
	const description =
		data.moderators.length === 0
			? "*Sin datos.*"
			: data.moderators
					.map((item, index) => {
						const parts = [
							item.bans ? `B: ${item.bans}` : "",
							item.kicks ? `K: ${item.kicks}` : "",
							item.mutes ? `M: ${item.mutes}` : "",
							item.warns ? `W: ${item.warns}` : "",
							item.restricts ? `R: ${item.restricts}` : "",
						].filter(Boolean);
						return `**${index + 1}.** <@${item.moderatorId}> — **${item.total}**${
							parts.length ? `\n↳ ${parts.join(" ")}` : ""
						}`;
					})
					.join("\n\n");
	return new Embed()
		.setTitle(`Top Moderadores — ${data.period}`)
		.setColor(COLORS.gold)
		.setDescription(description)
		.setTimestamp();
}

export function voiceRestrictDMEmbed(guildName: string): Embed {
	return new Embed()
		.setTitle(`¡Bienvenido/a a ${guildName}!`)
		.setColor(COLORS.blue)
		.setDescription(
			"Para cuidar la comunidad, durante las primeras **6 horas** no vas a poder entrar a los canales de voz. Después se te habilita solo.",
		)
		.setFooter({ text: "Si tienes alguna duda, contacta al staff." })
		.setTimestamp();
}

export function voiceUnrestrictDMEmbed(guildName: string): Embed {
	return new Embed()
		.setTitle("¡Ya puedes acceder a los canales de voz!")
		.setColor(COLORS.green)
		.setDescription(
			`Se cumplieron las 6 horas en **${guildName}**. Ya podés entrar a los canales de voz.`,
		)
		.setTimestamp();
}

export function memberJoinEmbed(data: {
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
}): Embed {
	const uses =
		data.inviteUses === null
			? "—"
			: data.inviteMaxUses === 0
				? `${data.inviteUses} / ∞`
				: `${data.inviteUses} / ${data.inviteMaxUses ?? "—"}`;
	const expires =
		data.inviteMaxAge === 0
			? "Permanente"
			: data.inviteCreatedAt && data.inviteMaxAge
				? `<t:${Math.floor((data.inviteCreatedAt.getTime() + data.inviteMaxAge * 1000) / 1000)}:R>`
				: "—";
	const fields = [
		{
			name: "Invitado por",
			value: data.inviterId
				? `<@${data.inviterId}> (\`${data.inviteCode ?? "?"}\`)`
				: data.inviteCode
					? `\`${data.inviteCode}\``
					: "Desconocida",
		},
		{ name: "Usos", value: uses, inline: true },
		{ name: "Invite vence", value: expires, inline: true },
	];
	if (data.inviterStats) {
		fields.push({
			name: "Personas invitadas",
			value: `Total: **${data.inviterStats.totalInvites}** • Actuales: **${data.inviterStats.currentMembers}**`,
		});
	}
	return new Embed()
		.setAuthor({ name: data.username, iconUrl: data.avatarUrl })
		.setColor(COLORS.blue)
		.setDescription(`<@${data.userId}> se unió al servidor.`)
		.addFields(fields)
		.setTimestamp();
}

export function invitesEmbed(data: {
	username: string;
	invites: Array<{ code: string; uses: number }>;
	joins: Array<{ inviteCode: string; userId: string }>;
}): Embed {
	const lines = data.invites.slice(0, 12).map((invite) => {
		const joiners = data.joins.filter((join) => join.inviteCode === invite.code).slice(0, 5);
		const names = joiners.map((join) => `<@${join.userId}>`).join(", ");
		const extra =
			data.joins.filter((join) => join.inviteCode === invite.code).length - joiners.length;
		return `\`${invite.code}\` — ${invite.uses} usos${names ? `: ${names}${extra > 0 ? ` y ${extra} más` : ""}` : " (nadie aún)"}`;
	});
	return new Embed()
		.setTitle(`Invites de @${data.username}`)
		.setColor(COLORS.blue)
		.setDescription(
			lines.length ? lines.join("\n") : "Este usuario no tiene invitaciones registradas.",
		)
		.setFooter({
			text: `${data.invites.length} invite(s) • ${data.joins.length} join(s) registrado(s)`,
		})
		.setTimestamp();
}

export function repNotificationEmbed(data: {
	giverId: string;
	giverName: string;
	receivers: Array<{ id: string; name: string }>;
	messageUrl: string;
	channelId: string;
	thanksContent: string;
	referencedContent: string | null;
}): Embed {
	const fields = [
		{ name: "CANAL", value: `<#${data.channelId}>` },
		{ name: "MIEMBRO AYUDADO", value: `<@${data.giverId}> (${data.giverId})` },
		{
			name: "MENSAJE DE AGRADECIMIENTO",
			value: `[Ver mensaje](${data.messageUrl})\n${truncate(data.thanksContent, 300)}`,
		},
		{
			name: "POSIBLES AYUDANTES",
			value: data.receivers
				.map((receiver, index) => `${index + 1}. (${receiver.id}) - <@${receiver.id}>`)
				.join("\n"),
		},
	];
	return new Embed()
		.setTitle("Se ha encontrado una nueva ayuda!")
		.setColor(COLORS.blue)
		.addFields(fields)
		.setTimestamp();
}

export function repStatsEmbed(data: {
	userId: string;
	username: string;
	avatarUrl?: string;
	points: number;
	currentTier: { minPoints: number; roleId: string } | null;
	nextTier: { minPoints: number; roleId: string } | null;
}): Embed {
	const current = data.currentTier
		? `<@&${data.currentTier.roleId}>`
		: CONFIG.ROLES.NOVATO
			? `<@&${CONFIG.ROLES.NOVATO}>`
			: "*Sin rol de reputación aún*";
	const progress = data.nextTier
		? `${data.points} / ${data.nextTier.minPoints} para <@&${data.nextTier.roleId}>`
		: `${data.points} pts — nivel máximo alcanzado`;
	return new Embed()
		.setTitle(`Reputación de ${data.username}`)
		.setColor(COLORS.blue)
		.setThumbnail(data.avatarUrl)
		.addFields(
			{ name: "Puntos", value: String(data.points), inline: true },
			{ name: "Rango actual", value: current, inline: true },
			{ name: "Progreso", value: progress },
		)
		.setFooter({ text: `ID: ${data.userId}` })
		.setTimestamp();
}

export function repRoleUpEmbed(data: {
	userId: string;
	roleNames: string[];
	points: number;
}): Embed {
	return new Embed()
		.setTitle("¡Subiste de rango!")
		.setColor(COLORS.gold)
		.setDescription(
			`<@${data.userId}> alcanzó **${data.roleNames.join(", ")}** con **${data.points} puntos** de reputación. ¡Felicitaciones!`,
		)
		.setTimestamp();
}

export function repRoleDownEmbed(data: {
	userId: string;
	roleNames: string[];
	points: number;
}): Embed {
	return new Embed()
		.setTitle("Bajaste de rango")
		.setColor(COLORS.red)
		.setDescription(
			`<@${data.userId}> bajó de **${data.roleNames.join(", ")}** y ahora tiene **${data.points} puntos** de reputación.`,
		)
		.setTimestamp();
}

export function repTopEmbed(data: { users: Array<{ userId: string; points: number }> }): Embed {
	const medals = ["🥇", "🥈", "🥉"];
	const description = data.users.length
		? data.users
				.map(
					(user, index) =>
						`${medals[index] ?? `${index + 1}.`} <@${user.userId}> — **${user.points}** pts`,
				)
				.join("\n")
		: "*Sin datos.*";
	return new Embed()
		.setTitle("🏆 Top Reputación")
		.setColor(COLORS.gold)
		.setDescription(description)
		.setTimestamp();
}

export function repLogEmbed(data: {
	giverId: string;
	giverName: string;
	receiverId: string;
	receiverName: string;
	points: number;
	newRoles: string[];
}): Embed {
	return new Embed()
		.setTitle("Punto de reputación otorgado")
		.setColor(COLORS.green)
		.setDescription(
			data.newRoles.length
				? `Nuevo rol: ${data.newRoles.map((role) => `<@&${role}>`).join(", ")}`
				: undefined,
		)
		.addFields(
			{ name: "Ayudante", value: `<@${data.receiverId}> (${data.receiverName})`, inline: true },
			{ name: "Puntos totales", value: String(data.points), inline: true },
			{ name: "Otorgado por", value: `<@${data.giverId}> (${data.giverName})` },
		)
		.setTimestamp();
}

export function systemStatsEmbed(
	stats: SystemStats,
	formatBytes: (bytes: number) => string,
	formatUptime: (seconds: number) => string,
): Embed {
	const embed = new Embed()
		.setTitle("📊 Estadísticas del Sistema")
		.setColor(COLORS.blue)
		.addFields(
			{
				name: "CPU",
				value: `${stats.cpu.brand} (${stats.cpu.cores} núcleos)\nUso: ${stats.cpu.load.toFixed(1)}% | ${stats.cpu.speed.toFixed(2)} GHz`,
			},
			{
				name: "Memoria RAM",
				value: `${formatBytes(stats.mem.used)} / ${formatBytes(stats.mem.total)} (${stats.mem.usedPercent.toFixed(1)}%)\nLibre: ${formatBytes(stats.mem.free)}`,
			},
			{
				name: "Sistema",
				value: `${stats.os.distro} ${stats.os.release}\nUptime: ${formatUptime(stats.os.uptime)}`,
			},
		);
	for (const disk of stats.disk.slice(0, 3)) {
		embed.addFields({
			name: `Disco ${disk.mount}`,
			value: `${formatBytes(disk.used)} / ${formatBytes(disk.size)} (${disk.use.toFixed(1)}%)\nLibre: ${formatBytes(disk.available)}`,
			inline: true,
		});
	}
	return embed.setTimestamp();
}

export function topNegativeEmbed(data: {
	period: string;
	users: Array<{ userId: string; points: number }>;
}): Embed {
	const description = data.users.length
		? data.users
				.map(
					(user, index) =>
						`${["😈", "👿", "💀"][index] ?? `${index + 1}.`} <@${user.userId}> — **${user.points}** pts`,
				)
				.join("\n")
		: "*Sin datos.*";
	return new Embed()
		.setTitle(`Top Reputación Negativa — ${data.period}`)
		.setColor(COLORS.red)
		.setDescription(description)
		.setTimestamp();
}

export { COLORS, truncate };
