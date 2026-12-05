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
	usuario: createUserOption({ description: "Usuario al que agregar reputación", required: true }),
	cantidad: createIntegerOption({
		description: "Cantidad de puntos a agregar (por defecto 1)",
		required: false,
		min_value: 1,
		max_value: 100,
	}),
};

@Declare({
	name: "add-rep",
	description: "Agrega puntos de reputación a un usuario",
	props: {
		requiredRoles: [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER],
	},
})
@Options(options)
@Middlewares(["auth"])
export default class AddRepCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const { usuario, cantidad = 1 } = ctx.options;
		const guildId = ctx.guildId;
		if (!guildId || !ctx.member) return;
		if (usuario.bot) {
			return ctx.write({
				embeds: [errorEmbed("Error", "No podés darle rep a un bot.")],
				flags: MessageFlags.Ephemeral,
			});
		}
		if (usuario.id === ctx.author.id) {
			return ctx.write({
				embeds: [errorEmbed("Error", "No te podés dar rep a vos mismo.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		const isAdmin = ctx.member.roles.keys.includes(CONFIG.ROLES.ADMIN);
		if (!isAdmin && cantidad > 1) {
			return ctx.write({
				embeds: [errorEmbed("Sin permiso", "Solo los admins pueden dar más de 1 punto a la vez.")],
				flags: MessageFlags.Ephemeral,
			});
		}
		const amount = isAdmin ? cantidad : 1;
		const runtime = getRuntime();
		const { points, addedRoles } = await runtime.services.reputation.addRep(
			guildId,
			usuario.id,
			ctx.author.id,
			amount,
			"manual",
		);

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
		});

		const singular = amount === 1;
		await ctx.write({
			embeds: [
				successEmbed(
					"Reputación agregada",
					cleanString`Se agreg${singular ? "ó" : "aron"} **${amount}** punto${singular ? "" : "s"} de reputación a <@${usuario.id}>.
					Puntos actuales: **${points}**
					${addedRoles.length > 0 ? `Nuevo rol: ${addedRoles.map((role) => `<@&${role}>`).join(", ")}` : ""}`,
				),
			],
			flags: MessageFlags.Ephemeral,
		});
	}
}
