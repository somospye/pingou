import type {
	ChannelInfo,
	DiscordApi,
	InviteInfo,
	MemberInfo,
	MessageInfo,
	WritePayload,
} from "@/core/ports";

export interface SentMessage {
	channelId: string;
	payload: WritePayload;
}

export class FakeDiscord implements DiscordApi {
	readonly messages: SentMessage[] = [];
	readonly dms: Array<{ userId: string; payload: WritePayload }> = [];
	readonly roles: Array<{
		guildId: string;
		userId: string;
		roleId: string;
		action: "add" | "remove";
	}> = [];
	readonly voiceMutes: Array<{ guildId: string; userId: string; muted: boolean }> = [];
	readonly timeouts: Array<{ guildId: string; userId: string; durationMs: number | null }> = [];
	members = new Map<string, MemberInfo>();
	invites = new Map<string, InviteInfo[]>();
	channels = new Map<string, ChannelInfo>();
	discordMessages = new Map<string, MessageInfo>();
	reactionUsers = new Map<string, Array<{ id: string; bot: boolean }>>();
	edits: Array<{ channelId: string; messageId: string; payload: WritePayload }> = [];
	deleted: Array<{ channelId: string; messageId: string }> = [];
	guildNames = new Map<string, string>();
	roleList: Array<{ id: string; name: string }> = [];
	createdRoles: Array<{ guildId: string; name: string; id: string }> = [];
	private messageCounter = 1;

	async sendMessage(channelId: string, payload: WritePayload): Promise<{ id: string }> {
		this.messages.push({ channelId, payload });
		return { id: `msg-${this.messageCounter++}` };
	}

	async editMessage(channelId: string, messageId: string, payload: WritePayload): Promise<void> {
		this.edits.push({ channelId, messageId, payload });
	}

	async timeoutMember(guildId: string, userId: string, durationMs: number | null): Promise<void> {
		this.timeouts.push({ guildId, userId, durationMs });
	}

	async deleteMessage(channelId: string, messageId: string): Promise<void> {
		this.deleted.push({ channelId, messageId });
	}

	async sendDM(userId: string, payload: WritePayload): Promise<void> {
		this.dms.push({ userId, payload });
	}

	async fetchMember(guildId: string, userId: string): Promise<MemberInfo | null> {
		return this.members.get(`${guildId}:${userId}`) ?? null;
	}

	async addRole(guildId: string, userId: string, roleId: string): Promise<void> {
		this.roles.push({ guildId, userId, roleId, action: "add" });
	}

	async removeRole(guildId: string, userId: string, roleId: string): Promise<void> {
		this.roles.push({ guildId, userId, roleId, action: "remove" });
	}

	async setVoiceMute(guildId: string, userId: string, muted: boolean): Promise<void> {
		this.voiceMutes.push({ guildId, userId, muted });
	}

	async fetchGuildName(guildId: string): Promise<string> {
		return this.guildNames.get(guildId) ?? "Test Guild";
	}

	async listInvites(guildId: string): Promise<InviteInfo[]> {
		return this.invites.get(guildId) ?? [];
	}

	async createForumPost(
		_forumId: string,
		_name: string,
		_payload: WritePayload,
	): Promise<{ id: string }> {
		return { id: `thread-${this.messageCounter++}` };
	}

	async deleteChannel(): Promise<void> {}

	async fetchChannel(channelId: string): Promise<ChannelInfo | null> {
		return this.channels.get(channelId) ?? null;
	}

	async fetchMessage(_channelId: string, messageId: string): Promise<MessageInfo | null> {
		return this.discordMessages.get(messageId) ?? null;
	}

	async fetchReactionUsers(
		_channelId: string,
		messageId: string,
	): Promise<Array<{ id: string; bot: boolean }>> {
		return this.reactionUsers.get(messageId) ?? [];
	}

	async listRoles(): Promise<Array<{ id: string; name: string }>> {
		return this.roleList;
	}

	async createRole(guildId: string, name: string): Promise<{ id: string }> {
		const role = { guildId, name, id: `role-${this.createdRoles.length + 1}` };
		this.createdRoles.push(role);
		return { id: role.id };
	}
}
