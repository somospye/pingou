import { z } from "zod";
import type { Logger } from "@/core/logger";
import { POST_QUALITY_PROMPT } from "@/services/ai/prompts";
import type { AiProvider } from "@/services/ai/provider";
import { classifyPost, type PostContent, type PostQuality } from "@/utils/postQuality";

const qualitySchema = z.object({
	quality: z.enum(["vague", "unclear", "specific"]),
	reason: z.string().max(200),
});

const MAX_BODY_CHARS = 1_500;

/**
 * Deterministic first pass; the model only resolves ambiguous posts. This
 * keeps the welcome flow fast for obvious cases and avoids an LLM call when
 * the AI is not configured.
 */
export class PostQualityService {
	constructor(
		private readonly provider: AiProvider,
		private readonly logger: Logger,
	) {}

	async classify(post: PostContent): Promise<PostQuality> {
		const baseline = classifyPost(post);
		if (baseline !== "unclear" || !this.provider.configured) return baseline;

		try {
			const { object } = await this.provider.completeObject("FAST", {
				schema: qualitySchema,
				maxTokens: 200,
				temperature: 0,
				timeoutMs: 4_000,
				messages: [
					{ role: "system", content: POST_QUALITY_PROMPT },
					{
						role: "user",
						content: `Título: ${post.title}\n\nCuerpo:\n${(post.body ?? "").slice(0, MAX_BODY_CHARS)}`,
					},
				],
			});
			return object.quality;
		} catch (error) {
			this.logger.warn({ error }, "post quality classification failed");
			return baseline;
		}
	}
}
