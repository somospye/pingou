import type { Message, UsingClient } from "seyfert";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import type { ThreadNoticeKind } from "@/discord/customIds";
import { buildThreadNotice } from "@/discord/notices";

const NOTICE_CHANNELS: Record<string, { kind: ThreadNoticeKind; suffix: string }> = {
	[CONFIG.CHANNELS.JOBS_OFFERS]: { kind: "job", suffix: "Empleo" },
	[CONFIG.CHANNELS.SERVICES_OFFERS]: { kind: "service", suffix: "Servicio" },
	[CONFIG.CHANNELS.UNPAID_PROJECTS]: { kind: "project", suffix: "Proyecto" },
};

export async function handleAutoThread(message: Message, client: UsingClient): Promise<boolean> {
	const autoChannels: readonly string[] = CONFIG.AUTO_THREAD_CHANNELS.filter(Boolean);
	if (!autoChannels.includes(message.channelId)) return false;

	const notice = NOTICE_CHANNELS[message.channelId];
	try {
		const raw = notice
			? `${message.author.username} - ${notice.suffix}`
			: message.content?.trim() || message.author.username;
		const thread = await client.messages.thread(message.channelId, message.id, {
			name: raw.slice(0, 100),
			auto_archive_duration: 1440,
		});

		if (notice) {
			await client.messages.write(thread.id, {
				...buildThreadNotice({
					kind: notice.kind,
					authorId: message.author.id,
					channelId: message.channelId,
					messageId: message.id,
					iconUrl: client.me.avatarURL(),
				}),
			});
		} else {
			await client.messages.write(thread.id, {
				content: `<@${message.author.id}>`,
				allowed_mentions: { users: [message.author.id] },
			});
		}
	} catch (error) {
		getRuntime().logger.error({ error }, "failed to create auto-thread");
	}
	return true;
}
