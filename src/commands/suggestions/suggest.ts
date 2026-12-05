import {
	Command,
	type CommandContext,
	createStringOption,
	Declare,
	Middlewares,
	Options,
} from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { suggestionEmbed } from "@/discord/embeds";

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
			embeds: [
				suggestionEmbed(
					{ username: ctx.author.username, avatarUrl: ctx.author.avatarURL() },
					sugerencia,
				),
			],
		});
		await message.react("✅");
		await message.react("❌");
		await ctx.client.messages.thread(message.channelId, message.id, {
			name: `Sugerencia de ${ctx.author.username}`,
		});

		await ctx.editOrReply({
			content:
				"Tu sugerencia se ha enviado con éxito." +
				`\n\nPuedes verla en https://discord.com/channels/${ctx.guildId}/${CONFIG.CHANNELS.SUGGESTIONS}/${message.id}`,
			flags: MessageFlags.Ephemeral,
		});
	}
}
