export type ModActionType = "ban" | "kick" | "mute" | "warn" | "restrict";

export type Period = "weekly" | "monthly" | "all";

export type JobType =
	| "bump_reminder"
	| "voice_unrestrict"
	| "mute_expire"
	| "restrict_expire"
	| "temp_role_remove";
