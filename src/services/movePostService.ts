import { CONFIG } from "@/config";
import type { Clock } from "@/core/clock";
import type { Logger } from "@/core/logger";
import type { DiscordApi } from "@/core/ports";
import { postMovedEmbed } from "@/discord/embeds";
import type { CommunityRepository, PendingMoveRow } from "@/repositories/communityRepository";

export interface ExecuteMoveInput {
	threadId: string;
	threadName: string;
	sourceForumId: string;
	targetForumId: string;
	reason: string;
	movedById: string;
}

export class MovePostService {
	constructor(
		private readonly repo: CommunityRepository,
		private readonly discord: DiscordApi,
		private readonly clock: Clock,
		private readonly logger: Logger,
	) {}

	async getPending(threadId: string): Promise<PendingMoveRow | null> {
		const pending = await this.repo.findPendingMove(threadId);
		if (!pending) return null;
		if (this.isExpired(pending)) {
			await this.repo.deletePendingMove(threadId);
			return null;
		}
		return pending;
	}

	isExpired(pending: Pick<PendingMoveRow, "createdAt">): boolean {
		return (
			pending.createdAt.getTime() + CONFIG.POST_MOVE.EXPIRY_HOURS * 60 * 60 * 1000 <
			this.clock.now().getTime()
		);
	}

	async createPending(data: {
		threadId: string;
		targetForumId: string;
		reason: string;
		initiatorId: string;
	}): Promise<void> {
		await this.repo.createPendingMove(data);
	}

	async addVote(threadId: string, voterId: string): Promise<PendingMoveRow | null> {
		return this.repo.addMoveVoter(threadId, voterId);
	}

	async deletePending(threadId: string): Promise<PendingMoveRow[]> {
		return this.repo.deletePendingMove(threadId);
	}

	async cleanupExpired(): Promise<void> {
		const cutoff = new Date(
			this.clock.now().getTime() - CONFIG.POST_MOVE.EXPIRY_HOURS * 60 * 60 * 1000,
		);
		await this.repo.deleteOldMoves(cutoff);
	}

	async executeMove(data: ExecuteMoveInput): Promise<{ id: string }> {
		const starter = await this.discord.fetchMessage(data.threadId, data.threadId).catch(() => null);
		let content =
			starter?.content?.trim() || "*No se pudo recuperar el contenido original del post.*";
		if (starter?.attachments.length) {
			content += `\n${starter.attachments.map((attachment) => attachment.url).join("\n")}`;
		}

		const thread = await this.discord.createForumPost(data.targetForumId, data.threadName, {
			content: content.slice(0, 2000),
			embeds: [
				postMovedEmbed({
					sourceForumId: data.sourceForumId,
					movedById: data.movedById,
					reason: data.reason,
				}),
			],
		});

		await this.discord
			.deleteChannel(data.threadId, `Post moved to forum ${data.targetForumId}`)
			.catch((error) => this.logger.error({ error }, "failed to delete original forum post"));
		await this.repo.deletePendingMove(data.threadId);
		return thread;
	}
}
