import { ComponentCommand, type ComponentContext } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { moveVoteRow } from "@/discord/components";
import { CUSTOM_IDS } from "@/discord/customIds";
import { errorEmbed, postMoveVoteEmbed } from "@/discord/embeds";

export default class MovePostVoteButton extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<"Button">) {
		return ctx.customId === CUSTOM_IDS.moveVote;
	}

	override async run(ctx: ComponentContext<"Button">) {
		const runtime = getRuntime();
		const threadId = ctx.channelId;
		const pending = await runtime.services.movePost.getPending(threadId);
		if (!pending) {
			await ctx.message.edit({ components: [] }).catch(() => {});
			return ctx.write({
				embeds: [errorEmbed("Votación expirada", "Esta votación ya no está activa.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		const thread = await ctx.client.channels.fetch(threadId).catch(() => null);
		if (!thread || !thread.isThread()) {
			await runtime.services.movePost.deletePending(threadId);
			return ctx.write({
				embeds: [errorEmbed("Error", "Este canal no es un post de foro.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		const moveData = {
			threadId,
			threadName: thread.name,
			sourceForumId: thread.parentId,
			targetForumId: pending.targetForumId,
			reason: pending.reason,
			movedById: pending.initiatorId,
		};

		if (ctx.author.id === thread.ownerId) {
			return this.executeMove(ctx, moveData);
		}
		if (ctx.author.id === pending.initiatorId) {
			return ctx.write({
				embeds: [
					errorEmbed(
						"Voto no permitido",
						"Iniciaste esta votación, no puedes votar a tu propia propuesta.",
					),
				],
				flags: MessageFlags.Ephemeral,
			});
		}
		if (pending.voterIds.includes(ctx.author.id)) {
			return ctx.write({
				embeds: [errorEmbed("Voto duplicado", "Ya votaste en esta propuesta.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		const updated = await runtime.services.movePost.addVote(threadId, ctx.author.id);
		if (!updated) {
			return ctx.write({
				embeds: [errorEmbed("Voto no registrado", "La votación ya no está activa.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		if (updated.voterIds.length >= CONFIG.POST_MOVE.REQUIRED_VOTES) {
			return this.executeMove(ctx, moveData);
		}

		await ctx.deferUpdate();
		return ctx.editOrReply({
			embeds: [
				postMoveVoteEmbed({
					targetForumId: updated.targetForumId,
					reason: updated.reason,
					initiatorId: updated.initiatorId,
					votes: updated.voterIds.length,
					requiredVotes: CONFIG.POST_MOVE.REQUIRED_VOTES,
				}),
			],
			components: [moveVoteRow(updated.voterIds.length, CONFIG.POST_MOVE.REQUIRED_VOTES)],
		});
	}

	private async executeMove(
		ctx: ComponentContext<"Button">,
		data: {
			threadId: string;
			threadName: string;
			sourceForumId: string;
			targetForumId: string;
			reason: string;
			movedById: string;
		},
	) {
		await ctx.deferUpdate();
		const runtime = getRuntime();
		const claimed = await runtime.services.movePost.deletePending(data.threadId);
		if (claimed.length === 0) return;

		const moved = await runtime.services.movePost.executeMove(data).catch((error) => {
			runtime.logger.error({ error }, "failed to move post");
			return null;
		});
		if (!moved) {
			await ctx
				.followup({
					embeds: [errorEmbed("Error", "No se pudo mover el post. Intentá de nuevo más tarde.")],
					flags: MessageFlags.Ephemeral,
				})
				.catch(() => {});
		}
	}
}
