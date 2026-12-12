import type { Env } from "@/config";
import { CONFIG } from "@/config";
import type { Clock } from "@/core/clock";
import { systemClock } from "@/core/clock";
import { createLogger, type Logger } from "@/core/logger";
import type { DiscordApi } from "@/core/ports";
import type { DatabaseHandle } from "@/database/client";
import { AiRepository } from "@/repositories/aiRepository";
import { CommunityRepository } from "@/repositories/communityRepository";
import { CooldownRepository } from "@/repositories/cooldownRepository";
import { InviteRepository } from "@/repositories/inviteRepository";
import { JobRepository } from "@/repositories/jobRepository";
import { ModerationRepository } from "@/repositories/moderationRepository";
import { ReputationRepository } from "@/repositories/reputationRepository";
import { SchedulerRepository } from "@/repositories/schedulerRepository";
import { UsersRepository } from "@/repositories/usersRepository";
import { AdGuardService } from "@/services/adGuardService";
import { AiService } from "@/services/ai/aiService";
import { AiMemoryService } from "@/services/ai/memoryService";
import { AiSdkProvider, type ModelConfig } from "@/services/ai/provider";
import { BumpService } from "@/services/bumpService";
import { InviteService } from "@/services/inviteService";
import { JobService } from "@/services/jobService";
import { ModerationService } from "@/services/moderationService";
import { MovePostService } from "@/services/movePostService";
import { PostQualityService } from "@/services/postQualityService";
import { RateLimitService } from "@/services/rateLimitService";
import { ReportService } from "@/services/reportService";
import { ReputationService } from "@/services/reputationService";
import { ResearchService } from "@/services/researchService";
import { ScamDomainService } from "@/services/scamDomainService";
import { ScamGuardService } from "@/services/scamGuardService";
import { SchedulerService } from "@/services/schedulerService";
import { SecretGuardService } from "@/services/secretGuardService";
import { StarboardService } from "@/services/starboardService";
import { TempRoleService } from "@/services/tempRoleService";
import { VoiceRestrictService } from "@/services/voiceRestrictService";

export interface Repositories {
	users: UsersRepository;
	cooldowns: CooldownRepository;
	moderation: ModerationRepository;
	reputation: ReputationRepository;
	invites: InviteRepository;
	jobs: JobRepository;
	community: CommunityRepository;
	scheduler: SchedulerRepository;
	ai: AiRepository;
}

export interface Services {
	rateLimit: RateLimitService;
	moderation: ModerationService;
	reputation: ReputationService;
	invites: InviteService;
	jobs: JobService;
	adGuard: AdGuardService;
	scheduler: SchedulerService;
	movePost: MovePostService;
	report: ReportService;
	voiceRestrict: VoiceRestrictService;
	bump: BumpService;
	tempRole: TempRoleService;
	secretGuard: SecretGuardService;
	scamDomains: ScamDomainService;
	scamGuard: ScamGuardService;
	starboard: StarboardService;
}

export interface Runtime {
	env: Env;
	logger: Logger;
	clock: Clock;
	database: DatabaseHandle;
	discord: DiscordApi;
	repos: Repositories;
	services: Services;
	ai: AiService;
	memory: AiMemoryService;
	research: ResearchService;
	postQuality: PostQualityService;
}

export interface CreateRuntimeOptions {
	env: Env;
	database: DatabaseHandle;
	discord: DiscordApi;
	clock?: Clock;
	logger?: Logger;
}

function resolveModels(
	override: readonly string[] | undefined,
	fallback: readonly ModelConfig[],
): readonly ModelConfig[] {
	return override && override.length > 0 ? override.map((id) => ({ id })) : fallback;
}

export function createRuntime(options: CreateRuntimeOptions): Runtime {
	const { env, database, discord } = options;
	const logger = options.logger ?? createLogger(env);
	const clock = options.clock ?? systemClock;
	const db = database.db;

	const repos: Repositories = {
		users: new UsersRepository(db),
		cooldowns: new CooldownRepository(db),
		moderation: new ModerationRepository(db),
		reputation: new ReputationRepository(db),
		invites: new InviteRepository(db),
		jobs: new JobRepository(db),
		community: new CommunityRepository(db),
		scheduler: new SchedulerRepository(db),
		ai: new AiRepository(db),
	};

	const provider = new AiSdkProvider({
		apiKey: env.AI_API_KEY,
		baseUrl: env.AI_BASE_URL,
		models: {
			FAST: resolveModels(env.AI_MODEL_FAST, CONFIG.AI.MODELS.FAST),
			COMPLEX: resolveModels(env.AI_MODEL_COMPLEX, CONFIG.AI.MODELS.COMPLEX),
			VISION: resolveModels(env.AI_MODEL_VISION, CONFIG.AI.MODELS.VISION),
		},
		timeouts: CONFIG.AI.TIMEOUT_MS,
		logger,
	});

	const research = new ResearchService(logger);
	const postQuality = new PostQualityService(provider, logger);
	const memory = new AiMemoryService(repos.ai, clock);
	const ai = new AiService(provider, research, memory, logger, {
		researchEnabled: env.FEATURE_RESEARCH,
	});

	const scheduler = new SchedulerService(repos.scheduler, clock, logger);
	const rateLimit = new RateLimitService(repos.cooldowns, clock);
	const moderation = new ModerationService(repos.moderation, discord, clock, logger, scheduler);
	const reputation = new ReputationService(repos.reputation, discord, logger);
	const invites = new InviteService(repos.invites, discord, logger);
	const jobs = new JobService(repos.jobs, repos.users, discord, logger);
	const adGuard = new AdGuardService(repos.community, clock, env.BOT_TOKEN);	const movePost = new MovePostService(repos.community, discord, clock, logger);
	const report = new ReportService(discord, logger);
	const voiceRestrict = new VoiceRestrictService(scheduler, discord, logger);
	const bump = new BumpService(repos.community, scheduler, discord, logger);
	const tempRole = new TempRoleService(scheduler, discord, logger);
	const secretGuard = new SecretGuardService(discord, logger);
	const scamDomains = new ScamDomainService(logger);
	const starboard = new StarboardService(repos.community, discord, logger);
	const scamGuard = new ScamGuardService(
		scamDomains,
		moderation,
		repos.moderation,
		repos.cooldowns,
		discord,
		logger,
		(url) => research.isSafeUrl(url),
	);

	return {
		env,
		logger,
		clock,
		database,
		discord,
		repos,
		services: {
			rateLimit,
			moderation,
			reputation,
			invites,
			jobs,
			adGuard,
			scheduler,
			movePost,
			report,
			voiceRestrict,
			bump,
			tempRole,
			secretGuard,
			scamDomains,
			scamGuard,
			starboard,
		},
		ai,
		memory,
		research,
		postQuality,
	};
}

let current: Runtime | null = null;

export function setRuntime(runtime: Runtime): void {
	current = runtime;
}

export function getRuntime(): Runtime {
	if (!current) throw new Error("Runtime has not been initialized");
	return current;
}

export function tryGetRuntime(): Runtime | null {
	return current;
}

/** Test helper. */
export function resetRuntime(): void {
	current = null;
}
