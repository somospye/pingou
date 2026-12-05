import { createHash } from "node:crypto";
import { CONFIG } from "@/config";
import type { Clock } from "@/core/clock";
import type { AdPostRow, CommunityRepository } from "@/repositories/communityRepository";

export class AdGuardService {
	constructor(
		private readonly repo: CommunityRepository,
		private readonly clock: Clock,
	) {}

	normalize(content: string): string {
		return content
			.toLowerCase()
			.replace(/https?:\/\/\S+/g, " ")
			.replace(/<a?:\w+:\d+>/g, " ")
			.replace(/<(?:@[!&]?|#)\d+>/g, " ")
			.replace(/[^\p{L}\p{N}\s]/gu, " ")
			.replace(/\s+/g, " ")
			.trim();
	}

	hash(normalized: string): string {
		return createHash("sha256").update(normalized).digest("hex");
	}

	jaccardSimilarity(a: string, b: string): number {
		const tokensA = new Set(a.split(" ").filter(Boolean));
		const tokensB = new Set(b.split(" ").filter(Boolean));
		if (tokensA.size === 0 || tokensB.size === 0) return 0;
		let intersection = 0;
		for (const token of tokensA) if (tokensB.has(token)) intersection += 1;
		const union = tokensA.size + tokensB.size - intersection;
		return union === 0 ? 0 : intersection / union;
	}

	async checkRepost(userId: string, channelId: string, content: string): Promise<AdPostRow | null> {
		const normalized = this.normalize(content);
		if (!normalized) return null;
		const since = new Date(
			this.clock.now().getTime() - CONFIG.AD_GUARD.WINDOW_DAYS * 24 * 60 * 60 * 1000,
		);
		const recent = await this.repo.findRecentAdPosts(userId, channelId, since);
		const hash = this.hash(normalized);
		return (
			recent.find(
				(post) =>
					post.contentHash === hash ||
					this.jaccardSimilarity(normalized, post.normalizedContent) >=
						CONFIG.AD_GUARD.SIMILARITY_THRESHOLD,
			) ?? null
		);
	}

	async recordPost(userId: string, channelId: string, content: string): Promise<void> {
		const normalized = this.normalize(content);
		if (!normalized) return;
		await this.repo.createAdPost({
			userId,
			channelId,
			contentHash: this.hash(normalized),
			normalizedContent: normalized,
		});
	}

	repostExpiresAt(createdAt: Date): Date {
		return new Date(createdAt.getTime() + CONFIG.AD_GUARD.WINDOW_DAYS * 24 * 60 * 60 * 1000);
	}

	async cleanup(): Promise<void> {
		await this.repo.deleteOldAdPosts(
			new Date(this.clock.now().getTime() - CONFIG.AD_GUARD.WINDOW_DAYS * 24 * 60 * 60 * 1000),
		);
	}
}
