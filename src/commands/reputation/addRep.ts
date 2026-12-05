import {
	Command,
	type CommandContext,
	createIntegerOption,
	createUserOption,
	Declare,
	Middlewares,
	Options,
} from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { challengeRepository } from "@/repositories/challengeRepository";
import { RepDeniedError } from "@/repositories/reputationRepository";
import { reputationService } from "@/services/reputationService";
import { Embeds } from "@/utils/embeds";
import { cleanString } from "@/utils/string";

const { MAX_POINTS, MAX_USES_PER_POST } = CONFIG.CHALLENGES;
const { ADMIN_MAX_POINTS } = CONFIG.REP_LIMITS;

const options = {
	usuario: createUserOption({
		description: "Usuario al que agregar reputación",
		required: true,
	}),
	cantidad: createIntegerOption({
		description: "Cantidad de puntos a agregar (por defecto 1)",
		required: false,
		min_value: 1,
		max_value: ADMIN_MAX_POINTS,
	}),
};

/**
 * Reglas según quién lo usa:
 * - Admin: hasta ADMIN_MAX_POINTS por vez, en cualquier canal y sin topes
 *   diarios. Su rep no cuenta para los topes de nadie.
 * - Creador de retos, dentro de una publicación que abrió en el foro de retos:
 *   hasta MAX_POINTS por vez y MAX_USES_PER_POST usos por publicación.
 * - Moderador o helper: 1 punto, en cualquier canal, con los topes de
 *   CONFIG.REP_LIMITS.
 * - Quien recibe no puede pasar de REP_LIMITS.RECEIVER_PER_DAY en 24 horas
 *   sumando todo lo que no viene de admins.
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
		const { usuario: user, cantidad: amount = 1 } = ctx.options;
		const guildId = ctx.guildId;
		if (!guildId || !ctx.member) return;

		const fail = (title: string, detail: string) =>
			ctx.write({
				embeds: [Embeds.errorEmbed(title, detail)],
				flags: MessageFlags.Ephemeral,
			});

		if (user.bot) return fail("Error", "No puedes darle rep a un bot.");
		if (user.id === ctx.author.id) {
			return fail("Error", "No puedes darte rep a ti mismo.");
		}

		const userRoles = ctx.member.roles.keys ?? [];
		const isAdmin = userRoles.includes(CONFIG.ROLES.ADMIN);
		const isStaff = [CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER].some((id) =>
			userRoles.includes(id),
		);
		const isCreator = userRoles.includes(CONFIG.ROLES.CHALLENGE_CREATOR);

		let inChallengeThread = false;
		let ownsThread = false;
		if (!isAdmin && isCreator) {
			const channel = await ctx.channel().catch(() => null);
			if (
				channel?.isThread() &&
				channel.parentId === CONFIG.CHANNELS.CHALLENGES
			) {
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

		let challengeUses = 0;
		let result: Awaited<
			ReturnType<typeof reputationService.addRepAndCheckRoles>
		>;
		try {
			result = await reputationService.addRepAndCheckRoles(ctx.client, {
				guildId,
				receiverId: user.id,
				giverId: ctx.author.id,
				amount,
				reason: isAdmin ? "admin" : inChallengePost ? "reto" : "manual",
				limits: isAdmin ? undefined : inChallengePost ? "receiver" : "staff",
				// El uso del reto va en la misma transacción que la rep
				beforeInsert: inChallengePost
					? async (tx) => {
							challengeUses = await challengeRepository.reserveUse(
								{
									threadId: ctx.channelId,
									userId: user.id,
									points: amount,
									givenBy: ctx.author.id,
								},
								tx,
							);
						}
					: undefined,
			});
		} catch (err) {
			if (err instanceof RepDeniedError) return fail(err.title, err.detail);
			throw err;
		}
		const { points, addedRoles } = result;

		if (addedRoles.length) {
			const roleNames = await Promise.all(
				addedRoles.map((roleId) =>
					ctx.client.roles
						.fetch(guildId, roleId)
						.then((r) => r?.name ?? roleId)
						.catch(() => roleId),
				),
			);

			await ctx.client.messages.write(ctx.channelId, {
				embeds: [
					Embeds.repRoleUpEmbed({
						userId: user.id,
						roleNames,
						points,
					}),
				],
			});
		}

		await reputationService
			.sendLogRep(ctx.client, {
				giverId: ctx.author.id,
				giverName: ctx.author.name,
				newRoles: addedRoles,
				points,
				receiverId: user.id,
				receiverName: user.name,
				amount,
				reason: inChallengePost ? "reto" : undefined,
			})
			.catch(console.error);

		const singular = amount === 1;

		await ctx.write({
			embeds: [
				Embeds.successEmbed(
					"Reputación agregada",
					cleanString`Se agreg${singular ? "ó" : "aron"} **${amount}** punto${singular ? "" : "s"} de reputación a <@${user.id}>.
                    Puntos actuales: **${points}**
                    ${addedRoles.length > 0 ? `Nuevo rol: ${addedRoles.map((r) => `<@&${r}>`).join(", ")}` : ""}
                    ${challengeUses > 0 ? `Usos en esta publicación: **${challengeUses}/${MAX_USES_PER_POST}**` : ""}`,
				),
			],
			flags: MessageFlags.Ephemeral,
		});
	}
}
