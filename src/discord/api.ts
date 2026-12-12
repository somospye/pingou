import type { UsingClient } from "seyfert";
import type {
	ChannelInfo,
	DiscordApi,
	InviteInfo,
	MemberInfo,
	MessageInfo,
	WritePayload,
} from "@/core/ports";

export class SeyfertDiscordApi implements DiscordApi {
	constructor(private readonly client: UsingClient) {}

	async sendMessage(channelId: string, payload: WritePayload): Promise<{ id: string }> {
		const message = await this.client.messages.write(
			channelId,
			payload as unknown as Parameters<UsingClient["messages"]["write"]>[1],
		);
		return { id: message.id };
	}

	async editMessage(channelId: string, messageId: string, payload: WritePayload): Promise<void> {
		await this.client.messages.edit(
			messageId,
			channelId,
			payload as unknown as Parameters<UsingClient["messages"]["edit"]>[2],
		);
	}

	async timeoutMember(
		guildId: string,
		userId: string,
		durationMs: number | null,
		reason?: string,
	): Promise<void> {
		await this.client.members.timeout(guildId, userId, durationMs, reason);
	}

	async deleteMessage(channelId: string, messageId: string): Promise<void> {
		await this.client.messages.delete(messageId, channelId);
	}

	async sendDM(userId: string, payload: WritePayload): Promise<void> {
		await this.client.users.write(
			userId,
			payload as unknown as Parameters<UsingClient["users"]["write"]>[1],
		);
	}

	async fetchMember(guildId: string, userId: string): Promise<MemberInfo | null> {
		try {
			const member = await this.client.members.fetch(guildId, userId);
			return {
				id: member.id,
				username: member.username,
				displayName: member.displayName,
				roles: [...member.roles.keys],
				avatarUrl: member.avatarURL(),
			};
		} catch {
			return null;
		}
	}

	async addRole(guildId: string, userId: string, roleId: string): Promise<void> {
		await this.client.members.addRole(guildId, userId, roleId);
	}

	async removeRole(guildId: string, userId: string, roleId: string): Promise<void> {
		await this.client.members.removeRole(guildId, userId, roleId);
	}

	async setVoiceMute(
		guildId: string,
		userId: string,
		muted: boolean,
		reason?: string,
	): Promise<void> {
		await this.client.members.edit(guildId, userId, { mute: muted }, reason);
	}

	async fetchGuildName(guildId: string): Promise<string> {
		const guild = await this.client.guilds.fetch(guildId);
		return guild.name ?? guildId;
	}

	async listInvites(guildId: string): Promise<InviteInfo[]> {
		const result = await this.client.invites.guilds.list(guildId).catch(() => []);
		const invites = (Array.isArray(result) ? result : Object.values(result)) as Array<{
			code: string;
			uses: number;
			inviter?: { id: string };
			maxUses?: number;
			maxAge?: number;
			createdAt?: string | null;
		}>;
		return invites.map((invite) => ({
			code: invite.code,
			uses: invite.uses,
			inviterId: invite.inviter?.id,
			maxUses: invite.maxUses,
			maxAge: invite.maxAge,
			createdAt: invite.createdAt ? new Date(invite.createdAt) : undefined,
		}));
	}

	async createForumPost(
		forumId: string,
		name: string,
		payload: WritePayload,
	): Promise<{ id: string }> {
		const thread = await this.client.channels.thread(forumId, {
			name: name.slice(0, 100),
			message: payload,
		} as unknown as Parameters<UsingClient["channels"]["thread"]>[1]);
		return { id: thread.id };
	}

	async deleteChannel(channelId: string, reason?: string): Promise<void> {
		await this.client.channels.delete(channelId, reason ? { reason } : undefined);
	}

	async fetchChannel(channelId: string): Promise<ChannelInfo | null> {
		const channel = await this.client.channels.fetch(channelId).catch(() => null);
		if (!channel) return null;
		return {
			id: channel.id,
			name: "name" in channel && typeof channel.name === "string" ? channel.name : "",
			parentId:
				"parentId" in channel && typeof channel.parentId === "string"
					? channel.parentId
					: undefined,
			ownerId:
				"ownerId" in channel && typeof channel.ownerId === "string" ? channel.ownerId : undefined,
			isThread: channel.isThread?.() ?? false,
			isForum: channel.isForum?.() ?? false,
			nsfw: "nsfw" in channel ? Boolean(channel.nsfw) : undefined,
		};
	}

	async fetchMessage(
		channelId: string,
		messageId: string,
		fresh = false,
	): Promise<MessageInfo | null> {
		const message = await this.client.messages.fetch(messageId, channelId, fresh).catch(() => null);
		if (!message) return null;
		return {
			id: message.id,
			channelId: message.channelId,
			guildId: message.guildId,
			content: message.content ?? "",
			authorId: message.author.id,
			authorName: message.author.username,
			attachments: message.attachments.map((attachment) => ({
				url: attachment.url,
				filename: attachment.filename,
				contentType: attachment.contentType,
				size: attachment.size,
			})),
			url: message.url,
			authorAvatar: message.author.avatarURL?.(),
			authorBot: Boolean(message.author.bot),
			createdAt: new Date(message.createdTimestamp),
			reference: message.referencedMessage
				? {
						authorName: message.referencedMessage.author?.username ?? "alguien",
						content: message.referencedMessage.content ?? "",
					}
				: null,
		};
	}

	async fetchReactionUsers(
		channelId: string,
		messageId: string,
		emoji: string,
	): Promise<Array<{ id: string; bot: boolean }>> {
		const users = await this.client.reactions.fetch(messageId, channelId, emoji, { limit: 100 });
		return users.map((user) => ({ id: user.id, bot: Boolean(user.bot) }));
	}

	async listRoles(guildId: string): Promise<Array<{ id: string; name: string }>> {
		const roles = await this.client.roles.list(guildId, true);
		return roles.map((role) => ({ id: role.id, name: role.name }));
	}

	async createRole(guildId: string, name: string, reason?: string): Promise<{ id: string }> {
		const role = await this.client.roles.create(guildId, { name }, reason);
		return { id: role.id };
	}
}
