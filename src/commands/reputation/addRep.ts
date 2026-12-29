import {
	type AllChannels,
	Command,
	type CommandContext,
	createIntegerOption,
	createUserOption,
	Declare,
	Middlewares,
	Options,
} from "seyfert";
import { CONFIG } from "@/config";
import type { Transaction } from "@/database";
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
 * - Admin: hasta ADMIN_MAX_POINTS por vez y sin topes diarios.
 * - Creador de retos, en una publicación que abrió en el foro de retos: hasta
 *   MAX_POINTS por vez y MAX_USES_PER_POST veces por publicación.
 * - Moderador o helper: 1 punto por vez.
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

		await ctx.deferReply(true);

		const fail = (title: string, detail: string) =>
			ctx.editOrReply({ embeds: [Embeds.errorEmbed(title, detail)] });

		if (user.bot) return fail("Error", "No puedes darle rep a un bot.");
		if (user.id === ctx.author.id) {
			return fail("Error", "No puedes darte rep a ti mismo.");
		}

		const userRoles = ctx.member.roles.keys;
		const isAdmin = userRoles.includes(CONFIG.ROLES.ADMIN);
		const isStaff =
			userRoles.includes(CONFIG.ROLES.MODERATOR) ||
			userRoles.includes(CONFIG.ROLES.HELPER);
		const inOwnChallenge =
			!isAdmin &&
			userRoles.includes(CONFIG.ROLES.CHALLENGE_CREATOR) &&
			isOwnChallenge(await ctx.channel(), ctx.author.id);

		if (!isAdmin && !isStaff && !inOwnChallenge) {
			return fail(
				"Solo en tus retos",
				`Puedes dar rep dentro de las publicaciones que abriste en <#${CONFIG.CHANNELS.CHALLENGES}>: hasta ${MAX_POINTS} por vez y ${MAX_USES_PER_POST} veces por publicación.`,
			);
		}

		const maxAmount = isAdmin
			? ADMIN_MAX_POINTS
			: inOwnChallenge
				? MAX_POINTS
				: 1;
		if (amount > maxAmount) {
			return fail(
				"Demasiados puntos",
				`Aquí puedes dar hasta ${maxAmount} de rep por vez.`,
			);
		}

		const reason = isAdmin ? "admin" : inOwnChallenge ? "reto" : "manual";
		let challengeUses = 0;
		const reserveChallengeUse = async (tx: Transaction) => {
			challengeUses = await challengeRepository.reserveUse(
				{
					threadId: ctx.channelId,
					userId: user.id,
					points: amount,
					givenBy: ctx.author.id,
				},
				tx,
			);
		};

		const result = await reputationService
			.addRepAndCheckRoles(
				ctx.client,
				{
					guildId,
					receiverId: user.id,
					giverId: ctx.author.id,
					amount,
					reason,
				},
				inOwnChallenge ? reserveChallengeUse : undefined,
			)
			.catch((err) => {
				if (err instanceof RepDeniedError) return err;
				throw err;
			});
		if (result instanceof RepDeniedError) {
			return fail(result.title, result.message);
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

			await ctx.client.messages
				.write(ctx.channelId, {
					embeds: [
						Embeds.repRoleUpEmbed({
							userId: user.id,
							roleNames,
							points,
						}),
					],
				})
				.catch(console.error);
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
				reason,
			})
			.catch(console.error);

		const singular = amount === 1;

		await ctx.editOrReply({
			embeds: [
				Embeds.successEmbed(
					"Reputación agregada",
					cleanString`Se agreg${singular ? "ó" : "aron"} **${amount}** punto${singular ? "" : "s"} de reputación a <@${user.id}>.
                    Puntos actuales: **${points}**
                    ${addedRoles.length > 0 ? `Nuevo rol: ${addedRoles.map((r) => `<@&${r}>`).join(", ")}` : ""}
                    ${challengeUses > 0 ? `Usos en esta publicación: **${challengeUses}/${MAX_USES_PER_POST}**` : ""}`,
				),
			],
		});
	}
}

function isOwnChallenge(channel: AllChannels, userId: string) {
	return (
		channel.isThread() &&
		channel.parentId === CONFIG.CHANNELS.CHALLENGES &&
		channel.ownerId === userId
	);
}
