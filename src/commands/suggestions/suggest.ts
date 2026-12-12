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
import { ephemeral, status, suggestionCard } from "@/discord/cards";

const options = {
	sugerencia: createStringOption({
		description: "Escribe aquí el contenido de tu sugerencia",
		required: true,
		min_length: 16,
	}),
};

@Declare({
	name: "sugerir",
	description: "Haz una sugerencia al servidor",
	props: { cooldown: 3600, cooldownKey: "suggest" },
})
@Options(options)
@Middlewares(["cooldown"])
export default class SuggestCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const { sugerencia } = ctx.options;
		await ctx.deferReply(true);

		const message = await ctx.client.messages.write(CONFIG.CHANNELS.SUGGESTIONS, {
			...suggestionCard(
				{ username: ctx.author.username, avatarUrl: ctx.author.avatarURL() },
				sugerencia,
			),
		});
		await message.react("✅");
		await message.react("❌");
		await ctx.client.messages.thread(message.channelId, message.id, {
			name: `Sugerencia de ${ctx.author.username}`,
		});

		// Se guarda para que el autor pueda borrarla con /eliminar-sugerencia.
		// Si falla, la sugerencia queda publicada igual.
		const runtime = getRuntime();
		await runtime.repos.community
			.createSuggestion({
				messageId: message.id,
				channelId: message.channelId,
				userId: ctx.author.id,
				content: sugerencia,
			})
			.catch((error) => runtime.logger.error({ error }, "failed to save suggestion"));

		await ctx.editOrReply({
			...ephemeral(
				status(
					"success",
					"Sugerencia enviada",
					`Puedes verla en https://discord.com/channels/${ctx.guildId}/${CONFIG.CHANNELS.SUGGESTIONS}/${message.id}\nSi te arrepientes, bórrala con /eliminar-sugerencia.`,
				),
			),
		});
	}
}
