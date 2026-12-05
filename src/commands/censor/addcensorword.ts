import {
	Command,
	type CommandContext,
	createStringOption,
	Declare,
	Middlewares,
	Options,
} from "seyfert";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { errorEmbed, successEmbed } from "@/discord/embeds";

const options = {
	palabra: createStringOption({
		description: "La palabra a agregar a la lista de censura",
		required: true,
	}),
};

@Declare({
	name: "addcensorword",
	description: "Agrega una palabra a la lista de censura",
	props: { requiredRoles: [CONFIG.ROLES.ADMIN] },
})
@Options(options)
@Middlewares(["auth"])
export default class AddCensorWordCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const runtime = getRuntime();
		if (!runtime.env.FEATURE_CENSOR) {
			return ctx.write({
				embeds: [errorEmbed("Censura desactivada", "El sistema de censura está desactivado.")],
			});
		}
		const added = await runtime.services.censor.addWord(ctx.options.palabra);
		return ctx.write({
			embeds: [
				added
					? successEmbed(
							"Palabra agregada",
							`\`${ctx.options.palabra}\` fue agregada a la lista de censura.`,
						)
					: errorEmbed(
							"Palabra ya existente",
							`\`${ctx.options.palabra}\` ya está en la lista de censura.`,
						),
			],
		});
	}
}
