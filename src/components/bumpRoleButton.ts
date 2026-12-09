import { ComponentCommand, type ComponentContext } from "seyfert";
import { getRuntime } from "@/core/container";
import { ephemeral, errorCard, successCard } from "@/discord/cards";
import { CUSTOM_IDS } from "@/discord/customIds";

export default class BumpRoleButton extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<"Button">) {
		return ctx.customId === CUSTOM_IDS.bumpToggle;
	}

	override async run(ctx: ComponentContext<"Button">) {
		const guildId = ctx.guildId;
		if (!guildId) return;
		await ctx.deferReply(true);

		const runtime = getRuntime();
		const roleId = await runtime.services.bump.ensureBumpRole().catch(() => null);
		if (!roleId) {
			return ctx.editOrReply({
				...ephemeral(errorCard("Bump rol", "No se pudo encontrar el rol de bump.")),
			});
		}

		const hasRole = ctx.member?.roles.keys.includes(roleId) ?? false;
		try {
			if (hasRole) {
				await runtime.discord.removeRole(guildId, ctx.author.id, roleId);
				await ctx.editOrReply({
					...ephemeral(successCard("Bump rol", "Ya no te recordaremos de bumpear. :(")),
				});
			} else {
				await runtime.discord.addRole(guildId, ctx.author.id, roleId);
				await ctx.editOrReply({
					...ephemeral(successCard("Bump rol", "¡Te avisaremos cuando puedas bumpear!")),
				});
			}
		} catch {
			await ctx.editOrReply({
				...ephemeral(errorCard("Bump rol", "No se pudo actualizar el rol.")),
			});
		}
	}
}
