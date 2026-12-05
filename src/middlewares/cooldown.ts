import { type CommandContext, createMiddleware } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { getRuntime } from "@/core/container";
import { errorEmbed } from "@/discord/embeds";

export const CooldownMiddleware = createMiddleware<void, CommandContext>(
	async ({ context, next, stop }) => {
		const seconds = context.command.props.cooldown;
		if (!seconds) return next();

		const userId = context.author.id;
		const key =
			context.command.props.cooldownKey ??
			("name" in context.command ? context.command.name : "global");
		const { rateLimit } = getRuntime().services;

		const active = await rateLimit.getCooldown(userId, key);
		if (active) {
			const expiresAt = Math.floor(active.expiresAt.getTime() / 1000);
			await context.write({
				embeds: [
					errorEmbed(
						"Cooldown Activo",
						`Este comando tiene un tiempo de espera. Podrás volver a usarlo <t:${expiresAt}:R>.`,
					),
				],
				flags: MessageFlags.Ephemeral,
			});
			return stop("Cooldown activo");
		}

		await rateLimit.setCooldown(userId, key, seconds);
		return next();
	},
);
