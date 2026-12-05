import { config } from "seyfert";
import { getEnv } from "./src/config/index.ts";

const env = getEnv();

const intents = [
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
];

if (env.ENABLE_MESSAGE_CONTENT) intents.push("MessageContent");

export default config.bot({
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
