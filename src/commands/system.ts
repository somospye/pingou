import { Command, type CommandContext, Declare } from "seyfert";
import { CONFIG } from "@/config";
import { systemStatsEmbed } from "@/discord/embeds";
import { formatBytes, formatUptime, getSystemStats } from "@/utils/system";

@Declare({
	name: "system",
	description: "Muestra estadísticas del sistema (RAM, CPU, disco)",
	props: { requiredRoles: [CONFIG.ROLES.ADMIN] },
})
export default class SystemCommand extends Command {
	override async run(ctx: CommandContext) {
		const stats = await getSystemStats();
		await ctx.write({ embeds: [systemStatsEmbed(stats, formatBytes, formatUptime)] });
	}
}
