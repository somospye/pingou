import { type CommandContext, createMiddleware } from "seyfert";
import { CONFIG } from "@/config";
import { ephemeral, noPermissionsCard } from "@/discord/cards";

export const AuthMiddleware = createMiddleware<void, CommandContext>(
	async ({ context, next, stop }) => {
		const requiredRoles = context.command.props.requiredRoles;
		if (!requiredRoles || requiredRoles.includes(CONFIG.ROLES.EVERYONE)) return next();

		const userRoles = context.member?.roles.keys ?? [];
		const allowed = requiredRoles.some((roleId) => roleId && userRoles.includes(roleId));
		if (!allowed) {
			await context.write({ ...ephemeral(noPermissionsCard()) });
			return stop("No tiene los roles requeridos");
		}
		return next();
	},
);
