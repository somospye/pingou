import {
	Command,
	type CommandContext,
	createStringOption,
	createUserOption,
	Declare,
	Middlewares,
	Options,
} from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { errorEmbed, successEmbed } from "@/discord/embeds";
import { enforceLimit, validateTarget } from "./flow";

const options = {
	usuario: createUserOption({ description: "El usuario a banear", required: true }),
	razon: createStringOption({ description: "Razón del baneo", required: true, min_length: 3 }),
};

@Declare({
	name: "ban",
	description: "Banea a un usuario del servidor",
	props: {
		requiredRoles: [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER],
	},
})
@Options(options)
@Middlewares(["auth"])
export default class BanCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const { usuario, razon } = ctx.options;
		const guildId = ctx.guildId;
		if (!guildId) return;
		if (usuario.bot) {
			return ctx.write({
				embeds: [errorEmbed("Error", "No podés realizar esta acción sobre un bot.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		await ctx.deferReply(true);
		if (!(await enforceLimit(ctx, "ban"))) return;
		if (!(await validateTarget(ctx, usuario.id, false, "No puedes banearte a ti mismo.")).ok)
			return;

		try {
			await ctx.client.members.ban(guildId, usuario.id, { reason: razon });
		} catch {
			return ctx.editOrReply({
				embeds: [
					errorEmbed("Error", "No se pudo banear al usuario. Verifica los permisos del bot."),
				],
				flags: MessageFlags.Ephemeral,
			});
		}

		const runtime = getRuntime();
		const action = await runtime.services.moderation.logAction({
			type: "ban",
			targetUserId: usuario.id,
			moderatorId: ctx.author.id,
			guildId,
			reason: razon,
		});
		await runtime.services.moderation.sendAuditLog({
			caseId: action.id,
			type: "ban",
			targetUserId: usuario.id,
			targetTag: usuario.username,
			moderatorId: ctx.author.id,
			moderatorTag: ctx.author.username,
			reason: razon,
			targetAvatar: usuario.avatarURL(),
		});

		await ctx.editOrReply({
			embeds: [
				successEmbed(
					"Usuario Baneado",
					`**${usuario.username}** baneado.\n**Caso:** #${action.id}`,
				),
			],
			flags: MessageFlags.Ephemeral,
		});
	}
}
