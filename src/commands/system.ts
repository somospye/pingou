import { Command, type CommandContext, Declare } from "seyfert";
import { CONFIG } from "@/config";
import { systemStatsCard } from "@/discord/cards";
import { formatBytes, formatUptime, getSystemStats } from "@/utils/system";

@Declare({
	name: "system",
	description: "Muestra estadísticas del sistema (RAM, CPU, disco)",
	props: { requiredRoles: [CONFIG.ROLES.ADMIN] },
})
export default class SystemCommand extends Command {
	override async run(ctx: CommandContext) {
		const stats = await getSystemStats();
		await ctx.write({ ...systemStatsCard(stats, formatBytes, formatUptime) });
	}
}
