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
import { getRuntime } from "@/core/container";
import { errorEmbed, successEmbed } from "@/discord/embeds";
import { cleanString } from "@/utils/string";

const options = {
	usuario: createUserOption({ description: "Usuario al que quitar reputación", required: true }),
	cantidad: createIntegerOption({
		description: "Cantidad de puntos a quitar (por defecto 1)",
		required: false,
		min_value: 1,
		max_value: 100,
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
			return ctx.write({
				embeds: [errorEmbed("Error", "No podés quitarle rep a un bot.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		const isAdmin = ctx.member.roles.keys.includes(CONFIG.ROLES.ADMIN);
		if (!isAdmin && cantidad > 1) {
			return ctx.write({
				embeds: [
					errorEmbed("Sin permiso", "Solo los admins pueden quitar más de 1 punto a la vez."),
				],
				flags: MessageFlags.Ephemeral,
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
		});

		const singular = amount === 1;
		await ctx.write({
			embeds: [
				successEmbed(
					"Reputación removida",
					cleanString`Se quit${singular ? "ó" : "aron"} **${amount}** punto${singular ? "" : "s"} de reputación a <@${usuario.id}>.
					Puntos actuales: **${points}**`,
				),
			],
			flags: MessageFlags.Ephemeral,
		});
	}
}
