import { Client, type ParseClient } from "seyfert";
import { assertConfig, CONFIG, getEnv } from "@/config";
import { botConfig } from "@/config/bot";
import { createRuntime, setRuntime } from "@/core/container";
import { createLogger } from "@/core/logger";
import { createDatabase } from "@/database/client";
import { enableEncryption } from "@/database/encryptExisting";
import { type QueryFn, runMigrations } from "@/database/migrate";
import { SeyfertDiscordApi } from "@/discord/api";
import { syncAppEmojis } from "@/discord/emojis";
import { SeyfertPingouPort } from "@/discord/pingouPort";
import { middlewares } from "@/middlewares";

async function bootstrap(): Promise<void> {
	const env = getEnv();
	assertConfig();
	const logger = createLogger(env);
	const database = createDatabase(env.POSTGRES_URL);
	await database.ping();

	const query: QueryFn = async <T>(sql: string, params?: readonly unknown[]) => {
		const response = await database.pool.query(sql, params ? [...params] : undefined);
		return response.rows as T[];
	};
	if (env.RUN_MIGRATIONS) {
		logger.info(await runMigrations(query, logger), "migrations applied");
	}
	await enableEncryption(env.DATA_ENCRYPTION_KEY, query, logger);

	const client = new Client({
		allowedMentions: { parse: [], roles: [CONFIG.ROLES.BUMP] },
		getRC: () => botConfig(),
	});
	client.setServices({ middlewares });
	const runtime = createRuntime({
		env,
		database,
		discord: new SeyfertDiscordApi(client),
		logger,
	});
	setRuntime(runtime);

	await client.start();
	await syncAppEmojis(
		{
			list: async () =>
				(await client.applications.listEmojis()).map((item) => ({
					id: item.id,
					name: item.name ?? "",
				})),
			create: async (name, image) => {
				const created = await client.applications.createEmoji({
					name,
					image: { data: image, type: "buffer" },
				});
				return { id: created.id, name: created.name ?? name };
			},
		},
		logger,
	)
		.then((result) => logger.info(result, "app emojis synced"))
		.catch((error) => logger.warn({ error }, "app emoji sync failed"));
	await client.uploadCommands({ cachePath: "./commands.json" });
	runtime.services.scheduler.start();
	// La lista de estafas solo sirve si el bot puede leer los mensajes
	if (env.ENABLE_MESSAGE_CONTENT) runtime.services.scamDomains.start();
	// Sin Message Content la IA solo ve menciones, respuestas a ella y DMs
	runtime.pingou.start(new SeyfertPingouPort(client, env.ENABLE_MESSAGE_CONTENT));
	if (!runtime.pingou.enabled) logger.warn("AI_API_KEY missing: Pingou AI is off");

	const cleanup = async (): Promise<void> => {
		const tasks = [
			runtime.services.rateLimit.cleanup(logger),
			runtime.services.moderation.cleanup(),
			runtime.services.movePost.cleanupExpired(),
			runtime.services.adGuard.cleanup(),
			runtime.pingou.applyRetention(),
		];
		const results = await Promise.allSettled(tasks);
		for (const result of results) {
			if (result.status === "rejected") {
				logger.error({ error: result.reason }, "periodic cleanup failed");
			}
		}
	};
	await cleanup();
	const cleanupTimer = setInterval(
		() => {
			void cleanup();
		},
		60 * 60 * 1000,
	);

	let shuttingDown = false;
	const shutdown = async (signal: string): Promise<void> => {
		if (shuttingDown) return;
		shuttingDown = true;
		logger.info({ signal }, "shutting down");
		clearInterval(cleanupTimer);
		runtime.services.scheduler.stop();
		runtime.pingou.stop();
		await client.close().catch((error) => logger.error({ error }, "failed to close client"));
		await database.close().catch((error) => logger.error({ error }, "failed to close database"));
		process.exit(0);
	};

	process.on("SIGINT", () => void shutdown("SIGINT"));
	process.on("SIGTERM", () => void shutdown("SIGTERM"));
	process.on("unhandledRejection", (error) => logger.error({ error }, "unhandled rejection"));
	process.on("uncaughtException", (error) => logger.fatal({ error }, "uncaught exception"));
}

await bootstrap().catch((error) => {
	process.stderr.write(`${error instanceof Error ? error.stack : String(error)}
`);
	process.exit(1);
});

declare module "seyfert" {
	interface SeyfertRegistry {
		middlewares: typeof middlewares;
		client: ParseClient<Client<true>>;
	}
	interface ExtraProps {
		requiredRoles?: string[];
		cooldown?: number;
		cooldownKey?: string;
	}
}
