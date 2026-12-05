import { type CommandContext, createMiddleware } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { noPermissionsEmbed } from "@/discord/embeds";

export const AuthMiddleware = createMiddleware<void, CommandContext>(
	async ({ context, next, stop }) => {
		const requiredRoles = context.command.props.requiredRoles;
		if (!requiredRoles || requiredRoles.includes(CONFIG.ROLES.EVERYONE)) return next();

		const userRoles = context.member?.roles.keys ?? [];
		const allowed = requiredRoles.some((roleId) => roleId && userRoles.includes(roleId));
		if (!allowed) {
			await context.write({ embeds: [noPermissionsEmbed()], flags: MessageFlags.Ephemeral });
			return stop("No tiene los roles requeridos");
		}
		return next();
	},
);
