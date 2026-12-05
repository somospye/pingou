import { Command, type CommandContext, Declare } from "seyfert";
import { CONFIG } from "@/config";
import { pingEmbed } from "@/discord/embeds";

@Declare({
	name: "ping",
	description: "Mira la latencia del bot",
	props: { requiredRoles: [CONFIG.ROLES.ADMIN] },
})
export default class PingCommand extends Command {
	override async run(ctx: CommandContext) {
		await ctx.write({ embeds: [pingEmbed(ctx.client.gateway.latency)] });
	}
}
