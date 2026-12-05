export type Snowflake = string;

export type ModActionType = "ban" | "kick" | "mute" | "warn" | "restrict";

export type Period = "weekly" | "monthly" | "all";

export type Complexity = "simple" | "complex";

export type JobType =
	| "bump_reminder"
	| "voice_unrestrict"
	| "mute_expire"
	| "restrict_expire"
	| "temp_role_remove";

export type ChatTurn = { role: "user" | "assistant"; content: string };

export type ModelTier = "FAST" | "COMPLEX" | "VISION";

export interface AiSource {
	url: string;
	content: string;
}

export interface ReplyTarget {
	author: string;
	content: string;
}
