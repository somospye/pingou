import { createEvent } from "seyfert";
import { getRuntime } from "@/core/container";

export default createEvent({
	data: { once: true, name: "guildsReady" },
	async run(_data, client) {
		const runtime = getRuntime();
		const result = await client.guilds.list().catch(() => []);
		const guilds = (Array.isArray(result) ? result : Object.values(result)) as Array<{
			id: string;
		}>;
		for (const guild of guilds) {
			await runtime.services.invites
				.initGuild(guild.id)
				.catch((error) => runtime.logger.error({ error }, "failed to init invites"));
		}
	},
});
