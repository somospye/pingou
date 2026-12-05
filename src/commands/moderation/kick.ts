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
	usuario: createUserOption({ description: "El usuario a expulsar", required: true }),
	razon: createStringOption({
		description: "Razón de la expulsión",
		required: true,
		min_length: 3,
	}),
};

@Declare({
	name: "kick",
	description: "Expulsa a un usuario del servidor",
	props: {
		requiredRoles: [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER],
	},
})
@Options(options)
@Middlewares(["auth"])
export default class KickCommand extends Command {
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
		if (!(await enforceLimit(ctx, "kick"))) return;
		if (!(await validateTarget(ctx, usuario.id, true, "No puedes expulsarte a ti mismo.")).ok)
			return;

		try {
			await ctx.client.members.kick(guildId, usuario.id, razon);
		} catch {
			return ctx.editOrReply({
				embeds: [
					errorEmbed("Error", "No se pudo expulsar al usuario. Verifica los permisos del bot."),
				],
				flags: MessageFlags.Ephemeral,
			});
		}

		const runtime = getRuntime();
		const action = await runtime.services.moderation.logAction({
			type: "kick",
			targetUserId: usuario.id,
			moderatorId: ctx.author.id,
			guildId,
			reason: razon,
		});
		await runtime.services.moderation.sendAuditLog({
			caseId: action.id,
			type: "kick",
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
					"Usuario Expulsado",
					`**${usuario.username}** expulsado.\n**Caso:** #${action.id}`,
				),
			],
			flags: MessageFlags.Ephemeral,
		});
	}
}
