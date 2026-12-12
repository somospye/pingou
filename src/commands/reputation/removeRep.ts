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
import { cleanString } from "@/utils/string";

const options = {
	usuario: createUserOption({ description: "Usuario al que quitar reputación", required: true }),
	cantidad: createIntegerOption({
		description: "Cantidad de puntos a quitar (por defecto 1)",
		required: false,
		min_value: 1,
		max_value: CONFIG.REP_LIMITS.ADMIN_MAX_POINTS,
	}),
};

@Declare({
	name: "remove-rep",
	description: "Quita puntos de reputación a un usuario",
	props: {
		requiredRoles: [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER],
	},
})
@Options(options)
@Middlewares(["auth"])
export default class RemoveRepCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const { usuario, cantidad = 1 } = ctx.options;
		const guildId = ctx.guildId;
		if (!guildId || !ctx.member) return;
		if (usuario.bot) {
			return ctx.write({ ...ephemeral(errorCard("Error", "No puedes quitarle rep a un bot.")) });
		}

		const isAdmin = ctx.member.roles.keys.includes(CONFIG.ROLES.ADMIN);
		if (!isAdmin && cantidad > 1) {
			return ctx.write({
				...ephemeral(
					errorCard("Sin permiso", "Solo los admins pueden quitar más de 1 punto a la vez."),
				),
			});
		}
		const amount = isAdmin ? cantidad : 1;
		const runtime = getRuntime();
		const { points, removedRoles } = await runtime.services.reputation.removeRep(
			guildId,
			usuario.id,
			ctx.author.id,
			amount,
			"manual",
		);

		if (removedRoles.length > 0) {
			const roleNames = await Promise.all(
				removedRoles.map((roleId) =>
					ctx.client.roles
						.fetch(guildId, roleId)
						.then((role) => role?.name ?? roleId)
						.catch(() => roleId),
				),
			);
			await runtime.services.reputation.announceRoleDown(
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
			newRoles: [],
			amount: -amount,
		});

		const singular = amount === 1;
		await ctx.write({
			...ephemeral(
				successCard(
					"Reputación removida",
					cleanString`Se quit${singular ? "ó" : "aron"} **${amount}** punto${singular ? "" : "s"} de reputación a <@${usuario.id}>.
					Puntos actuales: **${points}**`,
				),
			),
		});
	}
}
