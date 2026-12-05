import { ComponentCommand, type ComponentContext } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { getRuntime } from "@/core/container";
import { CUSTOM_IDS } from "@/discord/customIds";
import { errorEmbed, successEmbed } from "@/discord/embeds";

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
				embeds: [errorEmbed("Bump rol", "No se pudo encontrar el rol de bump.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		const hasRole = ctx.member?.roles.keys.includes(roleId) ?? false;
		try {
			if (hasRole) {
				await runtime.discord.removeRole(guildId, ctx.author.id, roleId);
				await ctx.editOrReply({
					embeds: [successEmbed("Bump rol", "Ya no te recordaremos de bumpear. :(")],
					flags: MessageFlags.Ephemeral,
				});
			} else {
				await runtime.discord.addRole(guildId, ctx.author.id, roleId);
				await ctx.editOrReply({
					embeds: [successEmbed("Bump rol", "¡Te avisaremos cuando puedas bumpear!")],
					flags: MessageFlags.Ephemeral,
				});
			}
		} catch {
			await ctx.editOrReply({
				embeds: [errorEmbed("Bump rol", "No se pudo actualizar el rol.")],
				flags: MessageFlags.Ephemeral,
			});
		}
	}
}
