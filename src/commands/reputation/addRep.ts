import {
	Command,
	type CommandContext,
	createIntegerOption,
	createUserOption,
	Declare,
	Middlewares,
	Options,
} from "seyfert";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { ephemeral, errorCard, successCard } from "@/discord/cards";
import { RepDeniedError } from "@/repositories/reputationRepository";
import { cleanString } from "@/utils/string";

const { MAX_POINTS, MAX_USES_PER_POST } = CONFIG.CHALLENGES;

const options = {
	usuario: createUserOption({ description: "Usuario al que agregar reputación", required: true }),
	cantidad: createIntegerOption({
		description: "Cantidad de puntos a agregar (por defecto 1)",
		required: false,
		min_value: 1,
		max_value: CONFIG.REP_LIMITS.ADMIN_MAX_POINTS,
	}),
};

/**
 * Reglas según quién lo usa:
 * - Admin: hasta ADMIN_MAX_POINTS por vez, en cualquier canal y sin topes
 *   diarios. Su rep se guarda con el motivo "admin" y no cuenta para nadie.
 * - Creador de retos, en una publicación que abrió en el foro de retos: hasta
 *   MAX_POINTS por vez y MAX_USES_PER_POST usos por publicación.
 * - Moderador o helper: 1 punto, en cualquier canal, con los topes de
 *   CONFIG.REP_LIMITS.
 * - Quien recibe no pasa de REP_LIMITS.RECEIVER_PER_DAY en 24 horas sumando
 *   todo lo que no viene de admins.
 */
@Declare({
	name: "add-rep",
	description: "Agrega puntos de reputación a un usuario",
	props: {
		requiredRoles: [
			CONFIG.ROLES.ADMIN,
			CONFIG.ROLES.MODERATOR,
			CONFIG.ROLES.HELPER,
			CONFIG.ROLES.CHALLENGE_CREATOR,
		],
	},
})
@Options(options)
@Middlewares(["auth"])
export default class AddRepCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const { usuario, cantidad: amount = 1 } = ctx.options;
		const guildId = ctx.guildId;
		if (!guildId || !ctx.member) return;

		const fail = (title: string, detail: string) =>
			ctx.write({ ...ephemeral(errorCard(title, detail)) });

		if (usuario.bot) return fail("Error", "No puedes darle rep a un bot.");
		if (usuario.id === ctx.author.id) return fail("Error", "No puedes darte rep a ti mismo.");

		const roles = ctx.member.roles.keys;
		const isAdmin = roles.includes(CONFIG.ROLES.ADMIN);
		const isStaff = [CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER].some((id) => roles.includes(id));
		const isCreator = roles.includes(CONFIG.ROLES.CHALLENGE_CREATOR);
		const runtime = getRuntime();

		let inChallengeThread = false;
		let ownsThread = false;
		if (!isAdmin && isCreator) {
			const channel = await runtime.discord.fetchChannel(ctx.channelId).catch(() => null);
			if (channel?.isThread && channel.parentId === CONFIG.CHANNELS.CHALLENGES) {
				inChallengeThread = true;
				ownsThread = channel.ownerId === ctx.author.id;
			}
		}
		const inChallengePost = inChallengeThread && ownsThread;

		if (!isAdmin && !inChallengePost) {
			if (!isStaff) {
				return inChallengeThread
					? fail(
							"Esta publicación no es tuya",
							"Solo puedes dar rep en las publicaciones de retos que abriste tú.",
						)
					: fail(
							"Úsalo dentro de una publicación de retos",
							`Abre una publicación en <#${CONFIG.CHANNELS.CHALLENGES}> y usa el comando ahí. En tus publicaciones puedes dar hasta ${MAX_POINTS} de rep por vez, ${MAX_USES_PER_POST} veces por publicación.`,
						);
			}
			if (amount > 1) {
				return fail(
					"Sin permiso",
					isCreator
						? `Fuera de tus retos solo puedes dar 1 punto a la vez. En tus publicaciones de <#${CONFIG.CHANNELS.CHALLENGES}> puedes dar hasta ${MAX_POINTS}.`
						: "Solo los admins pueden dar más de 1 punto a la vez.",
				);
			}
		}
		if (inChallengePost && amount > MAX_POINTS) {
			return fail(
				"Demasiados puntos",
				`En los retos puedes dar hasta ${MAX_POINTS} de rep por vez.`,
			);
		}

		const reason = isAdmin ? "admin" : inChallengePost ? "reto" : "manual";
		let challengeUses = 0;
		let result: Awaited<ReturnType<typeof runtime.services.reputation.addRep>>;
		try {
			result = await runtime.services.reputation.addRep(
				guildId,
				usuario.id,
				ctx.author.id,
				amount,
				reason,
				{
					limits: isAdmin ? undefined : inChallengePost ? "receiver" : "staff",
					// El uso del reto va en la misma transacción que la rep
					beforeInsert: inChallengePost
						? async (tx) => {
								challengeUses = await runtime.repos.reputation.reserveChallengeUse(tx, {
									threadId: ctx.channelId,
									userId: usuario.id,
									points: amount,
									givenBy: ctx.author.id,
								});
							}
						: undefined,
				},
			);
		} catch (error) {
			if (error instanceof RepDeniedError) return fail(error.title, error.message);
			throw error;
		}
		const { points, addedRoles } = result;

		if (addedRoles.length > 0) {
			const roleNames = await Promise.all(
				addedRoles.map((roleId) =>
					ctx.client.roles
						.fetch(guildId, roleId)
						.then((role) => role?.name ?? roleId)
						.catch(() => roleId),
				),
			);
			await runtime.services.reputation.announceRoleUp(
				ctx.channelId,
				usuario.id,
				roleNames,
				points,
			);
		}

		await runtime.services.reputation.sendLogRep({
			giverId: ctx.author.id,
			giverName: ctx.author.username,
			receiverId: usuario.id,
			receiverName: usuario.username,
			points,
			newRoles: addedRoles,
			amount,
			reason: inChallengePost ? "reto" : undefined,
		});

		const singular = amount === 1;
		await ctx.write({
			...ephemeral(
				successCard(
					"Reputación agregada",
					cleanString`Se agreg${singular ? "ó" : "aron"} **${amount}** punto${singular ? "" : "s"} de reputación a <@${usuario.id}>.
					Puntos actuales: **${points}**
					${addedRoles.length > 0 ? `Nuevo rol: ${addedRoles.map((role) => `<@&${role}>`).join(", ")}` : ""}
					${challengeUses > 0 ? `Usos en esta publicación: **${challengeUses}/${MAX_USES_PER_POST}**` : ""}`,
				),
			),
		});
	}
}
