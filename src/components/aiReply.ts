import { ComponentCommand, type ComponentContext } from "seyfert";
import { getRuntime } from "@/core/container";
import { forumAiRow } from "@/discord/components";
import { CUSTOM_IDS } from "@/discord/customIds";
import { splitForDiscord, startTyping } from "@/utils/aiReply";

/**
 * One-shot "Responder con IA" button for forum posts. It disables itself,
 * builds context from the title and readable replies, and lets the AI service
 * apply the same guardrails as a normal mention.
 */
export default class AIReplyButton extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<"Button">) {
		return ctx.customId === CUSTOM_IDS.aiForumReply;
	}

	override async run(ctx: ComponentContext<"Button">) {
		const threadId = ctx.channelId;
		await ctx.update({ components: [forumAiRow(true)] });

		const runtime = getRuntime();
		const stopTyping = startTyping(ctx.client, threadId);

		try {
			const thread = await ctx.client.channels.fetch(threadId).catch(() => null);
			const title = thread && "name" in thread ? thread.name : "";
			const starter = await ctx.client.messages.fetch(threadId, threadId).catch(() => null);
			const recent = await ctx.client.messages.list(threadId, { limit: 10 }).catch(() => []);
			const seen = new Set<string>();
			const readable = [starter, ...recent]
				.filter((message): message is NonNullable<typeof message> => Boolean(message))
				.filter((message) => {
					if (!message.content?.trim() || message.author.bot || seen.has(message.id)) return false;
					seen.add(message.id);
					return true;
				})
				.reverse()
				.map((message) => `${message.author.username}: ${message.content}`);

			const question = [`Título del post: ${title}`, ...readable].join("\n").trim();
			const answer = await runtime.ai.ask({
				question: question || "Responde al post del foro.",
				userId: ctx.author.id,
				channelId: threadId,
				guildId: ctx.guildId ?? null,
				researchAllowed: false,
			});

			await stopTyping();
			const chunks = splitForDiscord(answer.text);
			for (const [index, chunk] of chunks.entries()) {
				await ctx.client.messages.write(threadId, {
					content: chunk,
					allowed_mentions: { parse: [] },
					...(index === 0
						? {
								message_reference: {
									message_id: threadId,
									fail_if_not_exists: false,
								},
							}
						: {}),
				});
			}
		} catch (error) {
			runtime.logger.error({ error }, "failed to answer forum post");
			await stopTyping();
			await ctx.client.messages
				.write(threadId, {
					content: "No pude generar la respuesta. Prueba mencionándome con tu pregunta.",
					allowed_mentions: { parse: [] },
				})
				.catch(() => {});
		}
	}
}
