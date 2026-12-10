import { createHash, createHmac } from "node:crypto";
import { CONFIG } from "@/config";
import type { Clock } from "@/core/clock";
import type { AdPostRow, CommunityRepository } from "@/repositories/communityRepository";

/**
 * Detecta publicidad repetida en los canales de autopromoción. No guarda el
 * texto: cada palabra se guarda como un hash con clave (HMAC), así que la
 * base no permite recuperar las publicaciones ni adivinarlas probando un
 * diccionario, y la similitud se calcula igual sobre los hashes.
 */
export class AdGuardService {
	private readonly key: Buffer;

	constructor(
		private readonly repo: CommunityRepository,
		private readonly clock: Clock,
		secret: string,
	) {
		this.key = createHash("sha256").update(`ad-guard:${secret}`).digest();
	}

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
		return createHmac("sha256", this.key).update(normalized).digest("hex");
	}

	/** Cada palabra distinta como hash con clave, separadas por espacios. */
	wordHashes(normalized: string): string {
		const words = new Set(normalized.split(" ").filter(Boolean));
		return [...words]
			.map((word) => createHmac("sha256", this.key).update(word).digest("hex").slice(0, 16))
			.join(" ");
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
		const words = this.wordHashes(normalized);
		return (
			recent.find(
				(post) =>
					post.contentHash === hash ||
					this.jaccardSimilarity(words, post.wordHashes) >= CONFIG.AD_GUARD.SIMILARITY_THRESHOLD,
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
			wordHashes: this.wordHashes(normalized),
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
