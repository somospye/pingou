import { config } from "seyfert";
import { type Env, getEnv } from "./env";

const BASE_INTENTS = [
	"Guilds",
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

export function botConfig(env: Env = getEnv()) {
	// Los intents privilegiados van detrás de una variable: si se declaran sin
	// tenerlos aprobados, Discord cierra el gateway con 4014 y el bot no conecta.
	const intents: Array<(typeof BASE_INTENTS)[number] | "GuildMembers" | "MessageContent"> = [
		...BASE_INTENTS,
	];
	if (env.ENABLE_GUILD_MEMBERS) intents.push("GuildMembers");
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
