import {
	Command,
	type CommandContext,
	createChannelOption,
	createStringOption,
	Declare,
	Options,
} from "seyfert";
import { ChannelType, MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { moveVoteRow } from "@/discord/components";
import { errorEmbed, postMoveVoteEmbed, successEmbed } from "@/discord/embeds";

const options = {
	foro: createChannelOption({
		description: "Foro al que se moverá el post",
		required: true,
		channel_types: [ChannelType.GuildForum],
	}),
	motivo: createStringOption({
		description: "Motivo del traslado",
		required: true,
		max_length: 512,
	}),
};

const trustedRoles = [
	CONFIG.ROLES.ADMIN,
	CONFIG.ROLES.MODERATOR,
	CONFIG.ROLES.HELPER,
	...CONFIG.REP_TIERS.filter((tier) => tier.minPoints >= CONFIG.POST_MOVE.TRUST_MIN_REP_POINTS).map(
		(tier) => tier.roleId,
	),
];

@Declare({ name: "moverpost", description: "Mueve este post a otro foro" })
@Options(options)
export default class MovePostCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const { foro, motivo } = ctx.options;
		const runtime = getRuntime();

		const thread = await ctx.client.channels.fetch(ctx.channelId).catch(() => null);
		if (!thread || !thread.isThread()) {
			return ctx.write({
				embeds: [errorEmbed("Error", "Este comando solo puede usarse dentro de un post de foro.")],
				flags: MessageFlags.Ephemeral,
			});
		}
		const parent = await ctx.client.channels.fetch(thread.parentId).catch(() => null);
		if (!parent || !parent.isForum()) {
			return ctx.write({
				embeds: [errorEmbed("Error", "Este comando solo puede usarse dentro de un post de foro.")],
				flags: MessageFlags.Ephemeral,
			});
		}
		if (foro.id === parent.id) {
			return ctx.write({
				embeds: [errorEmbed("Error", "El post ya está en ese foro. Elegí otro.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		if (thread.ownerId === ctx.author.id) {
			await ctx.deferReply(true);
			const moved = await runtime.services.movePost
				.executeMove({
					threadId: thread.id,
					threadName: thread.name,
					sourceForumId: parent.id,
					targetForumId: foro.id,
					reason: motivo,
					movedById: ctx.author.id,
				})
				.catch((error) => {
					runtime.logger.error({ error }, "failed to move post (owner)");
					return null;
				});
			if (!moved) {
				return ctx.editOrReply({
					embeds: [errorEmbed("Error", "No se pudo mover el post. Intentá de nuevo más tarde.")],
				});
			}
			return ctx
				.editOrReply({
					embeds: [successEmbed("Post movido", `Tu post ahora está en <#${moved.id}>.`)],
				})
				.catch(() => {});
		}

		const memberRoles = ctx.member?.roles.keys ?? [];
		if (!trustedRoles.some((role) => role && memberRoles.includes(role))) {
			return ctx.write({
				embeds: [
					errorEmbed(
						"Acceso denegado",
						"Solo el autor, el staff o miembros con rango Veterano o superior pueden proponer mover un post.",
					),
				],
				flags: MessageFlags.Ephemeral,
			});
		}

		const existing = await runtime.services.movePost.getPending(thread.id);
		if (existing) {
			return ctx.write({
				embeds: [errorEmbed("Votación en curso", "Ya hay una votación activa para este post.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		await runtime.services.movePost.createPending({
			threadId: thread.id,
			targetForumId: foro.id,
			reason: motivo,
			initiatorId: ctx.author.id,
		});

		return ctx.write({
			embeds: [
				postMoveVoteEmbed({
					targetForumId: foro.id,
					reason: motivo,
					initiatorId: ctx.author.id,
					votes: 0,
					requiredVotes: CONFIG.POST_MOVE.REQUIRED_VOTES,
				}),
			],
			components: [moveVoteRow(0, CONFIG.POST_MOVE.REQUIRED_VOTES)],
		});
	}
}
