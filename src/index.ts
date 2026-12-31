import { Client, type ParseClient, type ParseMiddlewares } from "seyfert";
import { CONFIG } from "./config";
import { middlewares } from "./middlewares";
import { adGuardService } from "./services/adGuardService";
import { bumpService } from "./services/bumpService";
import { cooldownService } from "./services/cooldown";
import { miniChallengeService } from "./services/miniChallenges";
import { moderationService } from "./services/moderationService";
import { movePostService } from "./services/movePostService";
import { pingouService } from "./services/pingou";
import { schedulerService } from "./services/scheduler";
import { voiceRestrictService } from "./services/voiceRestrictService";

async function boostrap() {
	const client = new Client({
		allowedMentions: {
			parse: [],
			roles: [CONFIG.ROLES.BUMP],
		},
	});

	client.setServices({
		middlewares: middlewares,
	});

	await client.start();
	await client.uploadCommands({
		cachePath: "./commands.json",
	});

	setInterval(
		() => {
			cooldownService.cleanup().catch(console.error);
			moderationService.cleanupExpiredLimits().catch(console.error);
			movePostService.cleanupExpired().catch(console.error);
			adGuardService.cleanup().catch(console.error);
			pingouService.cleanup().catch(console.error);
		},
		1000 * 60 * 60,
	);

	setInterval(() => {
		pingouService.fireReminders(client).catch(console.error);
	}, 1000 * 30);

	setInterval(() => {
		miniChallengeService.publishIfDue(client).catch(console.error);
	}, 1000 * 60);

	await cooldownService.cleanup().catch(console.error);
	await adGuardService.cleanup().catch(console.error);
	await pingouService.cleanup().catch(console.error);
	await moderationService.cleanupExpiredLimits().catch(console.error);
	await movePostService.cleanupExpired().catch(console.error);
	await voiceRestrictService.recoverOnStartup(client).catch(console.error);
	await bumpService.ensureBumpRole(client).catch(console.error);
	await schedulerService.recoverOnStartup(client).catch(console.error);
}

await boostrap().catch((error) => {
	console.error(error);
	process.exit(1);
});

type Roles = (typeof CONFIG.ROLES)[keyof typeof CONFIG.ROLES];

declare module "seyfert" {
	interface UsingClient extends ParseClient<Client<true>> {}

	interface RegisteredMiddlewares
		extends ParseMiddlewares<typeof middlewares> {}

	interface ExtraProps {
		requiredRoles?: Roles[];
		cooldown?: number;
		cooldownKey?: string;
	}
}
