import type { ModActionType, Period } from "@/core/types";

export interface RoleLimits {
	warn: number;
	mute: number;
	kick: number;
	ban: number;
	restrict: number;
}

export type ModeratorTier = "helper" | "mod" | "admin";

export const CONFIG = {
	GUILD_ID: "1121137024129310823",
	EMOJIS: {
		PEPEDOWN: "768544166581633044",
		STAR: "⭐",
	},
	ROLES: {
		ADMIN: "1571339236362424360",
		MODERATOR: "1121140953550426122",
		HELPER: "1290753880191271007",
		RRHH: "1424546538289627277",
		RECRUITER: "1424544842809212988",
		PRIORITY_RECRUITER: "1501741014832910468",
		EVERYONE: "",
		NOVATO: "780597611496865792",
		PEPEDOWN: "1302062476266967201",
		BUMP: "1501756330669510857",
		CHALLENGE_CREATOR: "1399767438350090260",
	},
	RESTRICTIONS: {
		VOZ: "1307455233814823014",
		FOROS: "1385798023485063369",
		EMPLEOS: "984278721055830047",
	},
	CHANNELS: {
		STARBOARD: "1571339073199673444",
		SUGGESTIONS: "1571339073199673444",
		JOBS_OFFERS: "1571338244044361759",
		SERVICES_OFFERS: "1571338287996473478",
		UNPAID_PROJECTS: "1571338742986440714",
		JOBS_VERIFICATION: "925121655578173440",
		CHAT_GENERAL: "768329192131526686",
		MOD_LOG: "1571339073199673444",
		REPORTS: "1571339073199673444",
		JOIN_LOG: "844386147626385418",
		BUMP: "768329192131526686",
		REP_NOTIFICATION: "925121655578173440",
		REP_LOG: "1571339073199673444",
		CHAT_PROGRAMADORES: "807385882868580392",
		MEMES: "783188322087993346",
		CHALLENGES: "1550556400990822491",
	},
	MEMES_REACTIONS: ["796227219591921704", "♻️", "💤"] as string[],
	CATEGORIES: {
		FORUMS: "1290372079279145092",
	},
	AUTO_THREAD_CHANNELS: [
		"1571338244044361759",
		"1571338287996473478",
		"1571338742986440714",
		"1344535477268774912",
		"924436818718494740",
		"1249222442199814257",
	],
	AD_GUARD: {
		CHANNELS: ["1571338244044361759", "1571338287996473478", "1571338742986440714"] as string[],
		WINDOW_DAYS: 7,
		SIMILARITY_THRESHOLD: 0.85,
	},
	REPUTATION_FOR_PRIORITY: 5,
	// /add-rep de los creadores de retos: solo en publicaciones que abrieron en
	// el foro CHANNELS.CHALLENGES. Los admins no tienen estos límites.
	CHALLENGES: {
		MAX_POINTS: 10,
		MAX_USES_PER_POST: 5,
	},
	// Topes de rep en las últimas 24 horas. Los admins no tienen topes y su rep
	// (motivo "admin") no cuenta para el de nadie.
	REP_LIMITS: {
		// Máximo por comando, para que un número enorme no rompa la columna integer
		ADMIN_MAX_POINTS: 1000,
		// Lo que una persona puede recibir de quienes no son admins
		RECEIVER_PER_DAY: 25,
		// Lo que un moderador o helper puede dar en total y a la misma persona
		STAFF_PER_DAY: 20,
		STAFF_PER_RECEIVER_PER_DAY: 5,
	},
	// Starboard: con THRESHOLD ⭐ (sin contar al autor ni a bots) el mensaje
	// entra; sale cuando baja de REMOVE_BELOW, para que no entre y salga con
	// cada reacción. Requiere ENABLE_MESSAGE_CONTENT.
	STARBOARD: {
		THRESHOLD: 3,
		REMOVE_BELOW: 2,
	},
	// Anti-estafas: lista de dominios de Sinking Yachts (FishFish de respaldo).
	// Requiere ENABLE_MESSAGE_CONTENT.
	SCAM_GUARD: {
		MUTE_DAYS: 7,
		REFRESH_MINUTES: 30,
		APPEAL_DAYS: 30,
		MAX_REDIRECTS: 5,
		REDIRECT_TIMEOUT_MS: 3_000,
		LIST_URL: "https://phish.sinking.yachts/v2/all",
		RECENT_URL: "https://phish.sinking.yachts/v2/recent",
		FALLBACK_URL: "https://api.fishfish.gg/v1/domains?category=phishing&full=false",
		IDENTITY: "pingou (github.com/somospye/pingou)",
	},
	ROLE_LIMITS: {
		helper: { warn: -1, mute: 5, kick: 1, ban: 1, restrict: 1 },
		mod: { warn: -1, mute: 10, kick: 5, ban: 2, restrict: 2 },
		admin: { warn: -1, mute: -1, kick: -1, ban: -1, restrict: -1 },
	} satisfies Record<ModeratorTier, RoleLimits>,
	POST_MOVE: {
		REQUIRED_VOTES: 3,
		EXPIRY_HOURS: 24,
		TRUST_MIN_REP_POINTS: 80,
	},
	REP_TIERS: [
		{ minPoints: 1, roleId: "806755636288815115" },
		{ minPoints: 16, roleId: "805073774088945725" },
		{ minPoints: 40, roleId: "780597430861168660" },
		{ minPoints: 80, roleId: "1190365465327968256" },
		{ minPoints: 100, roleId: "769538041084903464" },
		{ minPoints: 150, roleId: "838285410995929119" },
	] as ReadonlyArray<{ minPoints: number; roleId: string }>,
	OTHER: {
		DISBOARD_ID: "302050872383242240",
		THANKS_TERMS: [
			"gracias",
			"grax",
			"grac",
			"muchas gracias",
			"mil gracias",
			"muchisimas gracias",
			"thanks",
			"thank you",
			"thankyou",
			"thx",
			"ty",
		],
	},
	AI: {
		BOT_NAME: "Pingou",
		/** Llamadas al modelo a la vez, como mucho. */
		MAX_PARALLEL: 4,
		/** Mensajes del canal que lee en cada turno. */
		HISTORY_SIZE: 40,
		/** En un hilo o post del foro lee más, y siempre el primer mensaje. */
		THREAD_HISTORY_SIZE: 70,
		/** Pasos del agente por turno (cada paso es una llamada al modelo). */
		MAX_STEPS: 5,
		/** GLM razona antes de responder: con menos tokens la respuesta se corta. */
		MIN_MAX_TOKENS: 1_500,
		TIMEOUT_MS: { main: 60_000, hard: 90_000, classify: 20_000, cheap: 20_000, reflect: 120_000 },
		/**
		 * Cuánto razona el modelo antes de responder. GLM viene en "max" por
		 * defecto: tarda mucho más y gasta más sin responder mejor en un chat.
		 */
		REASONING: {
			main: "low",
			hard: "high",
			classify: "low",
			cheap: "low",
			reflect: "high",
		} as Readonly<
			Record<"main" | "hard" | "classify" | "cheap" | "reflect", "low" | "high" | "max">
		>,
		TIMING: {
			/** Silencio que espera antes de evaluar si meterse. */
			SILENCE_MS: 45_000,
			/** Cuánto espera para medir cómo reaccionó la gente. */
			OUTCOME_WINDOW_MS: 10 * 60_000,
			/** "Personas activas" = escribieron en esta ventana. */
			ACTIVE_WINDOW_MS: 10 * 60_000,
			/** Cada cuánto revisa recordatorios, foros, mediciones y reflexión. */
			SWEEP_MS: 30_000,
			/** Reflexiona como mucho una vez cada... */
			REFLECT_MIN_GAP_MS: 30 * 60_000,
		},
		/** Puntaje mínimo para reaccionar cuando todavía no le toca hablar. */
		REACT_THRESHOLD: 6,
		/** Mínimo de personas distintas hablando para meterse solo. */
		MIN_PEOPLE: 2,
		/** Reflexiona al juntar esta cantidad de intervenciones medidas nuevas. */
		REFLECT_EVERY: 6,
		/** Probabilidad de probar algo distinto en vez de lo que mejor funciona. */
		EXPLORATION: 0.15,
		LEVELS: {
			bajo: { threshold: 8, cooldownMin: 40, maxPerHour: 1 },
			medio: { threshold: 7, cooldownMin: 15, maxPerHour: 2 },
			alto: { threshold: 6, cooldownMin: 6, maxPerHour: 4 },
		},
		/** Arranca metiéndose poco; si lo reciben bien, el aprendizaje lo suelta solo. */
		DEFAULT_LEVEL: "bajo",
		LIMITS: { THRESHOLD_MIN: 5, THRESHOLD_MAX: 9, COOLDOWN_MIN: 3, COOLDOWN_MAX: 120 },
		/**
		 * Estilos que prueba cuando se mete sin que lo llamen. Ninguno busca alargar
		 * la charla: Discord prohíbe los mensajes automáticos para mantener activo
		 * un server (Developer Policy, regla 13).
		 */
		STYLES: {
			reaccion: "Solo reacciona con un emoji, sin escribir.",
			corto: "Una sola frase corta y directa.",
			dato: "Aporta un dato concreto, un ejemplo o un link útil. Puedes buscar si hace falta.",
			humor: "Con humor: un comentario gracioso que encaje con la charla, sin forzarlo.",
		} as Readonly<Record<string, string>>,
		ATTACHMENTS: {
			MAX_IMAGES: 3,
			MAX_IMAGE_BYTES: 5 * 1024 * 1024,
			MAX_TEXT_BYTES: 2 * 1024 * 1024,
			MAX_TEXT_CHARS: 12_000,
			MAX_AUDIO_BYTES: 25 * 1024 * 1024,
			MAX_AUDIO_SECONDS: 5 * 60,
		},
	},
} as const;

const SNOWFLAKE = /^\d{17,20}$/;
const DISCORD_EMOJI = /^\d{17,20}$/;

export function validateConfig(config: typeof CONFIG = CONFIG): string[] {
	const errors: string[] = [];
	const checkId = (path: string, value: string): void => {
		if (!SNOWFLAKE.test(value))
			errors.push(`${path}: expected a 17-20 digit Discord ID, got "${value}"`);
	};

	checkId("GUILD_ID", config.GUILD_ID);
	checkId("EMOJIS.PEPEDOWN", config.EMOJIS.PEPEDOWN);
	for (const [key, value] of Object.entries(config.ROLES)) {
		if (key === "EVERYONE") {
			if (value !== "") errors.push('ROLES.EVERYONE: must stay "" (auth bypass sentinel)');
			continue;
		}
		checkId(`ROLES.${key}`, value);
	}
	for (const [key, value] of Object.entries(config.RESTRICTIONS))
		checkId(`RESTRICTIONS.${key}`, value);
	for (const [key, value] of Object.entries(config.CHANNELS)) checkId(`CHANNELS.${key}`, value);
	for (const [key, value] of Object.entries(config.CATEGORIES)) checkId(`CATEGORIES.${key}`, value);
	for (const [index, id] of config.AUTO_THREAD_CHANNELS.entries())
		checkId(`AUTO_THREAD_CHANNELS[${index}]`, id);
	for (const [index, tier] of config.REP_TIERS.entries())
		checkId(`REP_TIERS[${index}].roleId`, tier.roleId);
	checkId("OTHER.DISBOARD_ID", config.OTHER.DISBOARD_ID);
	config.MEMES_REACTIONS.forEach((emoji, index) => {
		if (!DISCORD_EMOJI.test(emoji) && !emoji.trim()) {
			errors.push(`MEMES_REACTIONS[${index}]: expected emoji ID or unicode emoji`);
		}
	});
	return errors;
}

export function assertConfig(config: typeof CONFIG = CONFIG): void {
	const errors = validateConfig(config);
	if (errors.length > 0) throw new Error(`Invalid CONFIG values:\n${errors.join("\n")}`);
}

export const PERIOD_LABELS: Record<Period, string> = {
	weekly: "Última semana",
	monthly: "Último mes",
	all: "Todo el tiempo",
};

export const MOD_ACTION_LABELS: Record<ModActionType, string> = {
	ban: "Usuario Baneado",
	kick: "Usuario Expulsado",
	mute: "Usuario Silenciado",
	warn: "Advertencia",
	restrict: "Restricción Aplicada",
};
