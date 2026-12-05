import { config } from "seyfert";
import { CONFIG } from "./constants";
import { getEnv } from "./env";

const BASE_INTENTS = [
	"Guilds",
	"GuildMembers",
	"GuildModeration",
	"GuildExpressions",
	"GuildIntegrations",
	"GuildWebhooks",
	"GuildInvites",
	"GuildVoiceStates",
	"GuildMessages",
	"GuildMessageReactions",
	"GuildMessageTyping",
	"DirectMessages",
	"DirectMessageReactions",
	"DirectMessageTyping",
	"GuildScheduledEvents",
	"AutoModerationConfiguration",
	"AutoModerationExecution",
	"GuildMessagePolls",
	"DirectMessagePolls",
] as const;

export function botConfig() {
	const env = getEnv();
	const intents: Array<(typeof BASE_INTENTS)[number] | "MessageContent"> = [...BASE_INTENTS];
	if (env.ENABLE_MESSAGE_CONTENT) intents.push("MessageContent");

	return config.bot({
		token: env.BOT_TOKEN,
		locations: {
			base: "src",
			commands: "commands",
			events: "events",
			components: "components",
		},
		intents,
		publicKey: env.PUBLIC_KEY,
		port: env.PORT,
	});
}

export { CONFIG };
