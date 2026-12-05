import z from "zod";

export interface RoleLimits {
	warn: number;
	mute: number;
	kick: number;
	ban: number;
	restrict: number;
}

export const CONFIG = {
	GUILD_ID: "768278151435386900",
	EMOJIS: {
		PEPEDOWN: "768544166581633044",
		STAR: "⭐",
	},
	ROLES: {
		ADMIN: "808889381187485736",
		MODERATOR: "994980515335643267",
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
		STARBOARD: "930504113718972516", // change this. ~elisiei
		SUGGESTIONS: "784608909817937920",
		JOBS_OFFERS: "793661563705360394",
		SERVICES_OFFERS: "901578179431530496",
		UNPAID_PROJECTS: "785303382314844160",
		JOBS_VERIFICATION: "925121655578173440",
		CHAT_GENERAL: "768329192131526686",
		MOD_LOG: "844385995352047646",
		REPORTS: "1521875580843200633", // same as MOD_LOG for now
		JOIN_LOG: "844386147626385418",
		BUMP: "768329192131526686",
		REP_NOTIFICATION: "925121655578173440",
		REP_LOG: "932871373280395314",
		CHAT_PROGRAMADORES: "807385882868580392",
		MEMES: "783188322087993346",
		CHALLENGES: "1550556400990822491",
	},
	MEMES_REACTIONS: ["796227219591921704", "♻️", "💤"] as string[],
	CATEGORIES: {
		FORUMS: "1290372079279145092",
	},
	AUTO_THREAD_CHANNELS: [
		"793661563705360394",
		"901578179431530496",
		"785303382314844160",
		"1344535477268774912",
		"924436818718494740",
		"1249222442199814257",
	],
	// Control de publicidad repetida en canales de autopromoción. Un usuario
	// no puede volver a publicar contenido igual o muy similar en el mismo
	// canal dentro de la ventana. Agregar acá otros canales de promo a vigilar.
	AD_GUARD: {
		CHANNELS: [
			"793661563705360394",
			"901578179431530496",
			"785303382314844160",
		] as string[], // JOBS_OFFERS
		WINDOW_DAYS: 7,
		SIMILARITY_THRESHOLD: 0.85,
	},
	REPUTATION_FOR_PRIORITY: 5,
	ROLE_LIMITS: {
		helper: { warn: -1, mute: 5, kick: 1, ban: 1, restrict: 1 },
		mod: { warn: -1, mute: 10, kick: 5, ban: 2, restrict: 2 },
		admin: { warn: -1, mute: -1, kick: -1, ban: -1, restrict: -1 },
	},
	POST_MOVE: {
		REQUIRED_VOTES: 3,
		EXPIRY_HOURS: 24,
		// Rep tiers desde este puntaje (Veterano+) pueden iniciar votaciones
		TRUST_MIN_REP_POINTS: 80,
	},
	// /add-rep para creadores de retos: solo dentro de una publicación que
	// abrieron en el foro CHANNELS.CHALLENGES. Los admins no tienen estos límites.
	CHALLENGES: {
		MAX_POINTS: 10,
		MAX_USES_PER_POST: 5,
	},
	// Topes de rep en las últimas 24 horas. Los admins no tienen topes y su rep
	// no cuenta para el de nadie.
	REP_LIMITS: {
		// Máximo por comando, solo para que un número enorme no rompa la base
		ADMIN_MAX_POINTS: 1000,
		// Lo que una persona puede recibir de quienes no son admins
		RECEIVER_PER_DAY: 25,
		// Lo que un moderador o helper puede dar en total y a la misma persona
		STAFF_PER_DAY: 20,
		STAFF_PER_RECEIVER_PER_DAY: 5,
	},
	REP_TIERS: [
		{ minPoints: 1, roleId: "806755636288815115" }, // Iniciante
		{ minPoints: 16, roleId: "805073774088945725" }, // Regular
		{ minPoints: 40, roleId: "780597430861168660" }, // Avanzado
		{ minPoints: 80, roleId: "1190365465327968256" }, // Veterano
		{ minPoints: 100, roleId: "769538041084903464" }, // Sabio
		{ minPoints: 150, roleId: "838285410995929119" }, // Experto
	],
	// Activa o desactiva el sistema de censura de palabras
	CENSOR_ENABLED: false as boolean,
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
		// Activa o desactiva la investigación web en respuestas de IA.
		// Cuando está en false, el bot responde solo con el conocimiento del
		// modelo (sin DDG/Jina), sin tocar el rate limit de research.
		RESEARCH_ENABLED: true as boolean,
		// Búsquedas web por usuario por minuto (las repreguntas también buscan)
		RESEARCH_PER_MINUTE: 5,

		// Modelos de NVIDIA NIM en orden de preferencia: si uno falla, tarda
		// demasiado o responde vacío, se prueba el siguiente. FAST se usa para
		// las preguntas comunes y COMPLEX cuando la pregunta es complicada
		// (ver utils/aiComplexity.ts y el planner). `extra` se agrega tal cual al body de la request.
		// Catálogo: https://build.nvidia.com/models
		MODELS: {
			FAST: [
				{
					id: "nvidia/nemotron-3.5-lightning-30b-a3b",
					// Sin razonamiento previo para que responda rápido
					extra: { chat_template_kwargs: { enable_thinking: false } },
				},
				{ id: "nvidia/nemotron-3.5-bolt-e4b" },
			],
			COMPLEX: [
				{ id: "nvidia/nemotron-3.5-super-vl-120b-a12b" },
				{ id: "nvidia/nemotron-3-ultra-550b-a55b" },
			],
			// Preguntas con imágenes adjuntas: solo modelos que aceptan imágenes.
			// Si fallan, se responde con COMPLEX sin las imágenes.
			VISION: [{ id: "nvidia/nemotron-3.5-super-vl-120b-a12b" }],
		} as Record<
			"FAST" | "COMPLEX" | "VISION",
			ReadonlyArray<{ id: string; extra?: Record<string, unknown> }>
		>,
		// Tiempo máximo por modelo antes de pasar al siguiente
		TIMEOUT_MS: { FAST: 20_000, COMPLEX: 60_000, VISION: 60_000 },

		// Historial de conversación por usuario: últimos mensajes con Pingou
		// que se le pasan al modelo como contexto. Se borra solo pasado
		// MAX_AGE_DAYS y cada usuario puede borrarlo con /olvidar.
		HISTORY: { MAX_MESSAGES: 10, MAX_AGE_DAYS: 7 },

		// Adjuntos de texto (código, logs) que se leen e incluyen en la pregunta
		ATTACHMENTS: { MAX_TEXT_BYTES: 100_000, MAX_TEXT_CHARS: 8_000 },

		// Score por reputación de dominio para rankear URLs candidatas del
		// SERP cuando hacemos research web. Las entradas se evalúan en orden:
		// CADA regex que matchea suma su score al total (los puntos acumulan).
		// Reordenar / editar este array cambia qué fuentes preferimos sin
		// tocar código. Boost positivo para docs/oficiales/canónicas;
		// penalización negativa para spam/clickbait/trackers.
		URL_RANKING: [
			// Boost — máxima prioridad: docs oficiales (regex de subdominio "docs")
			{ pattern: /\bdocs?\.(?:[\w-]+\.)+\w+\//, score: 12 },
			{ pattern: /developer\.mozilla\.org|mdn\b/, score: 10 },
			// Source canónicas
			{ pattern: /github\.com\/[^/]+\/[^/]+/, score: 8 },
			{ pattern: /stackoverflow\.com\/questions/, score: 7 },
			{ pattern: /wikipedia\.org\/wiki/, score: 6 },
			// Sitios oficiales de proyectos (github.io, .io, .dev)
			{ pattern: /github\.io/, score: 5 },
			{ pattern: /\b(?:\w+\.)+(?:io|dev)\b/, score: 3 },
			// Blogs técnicos conocidos
			{ pattern: /dev\.to|medium\.com|hashnode\.com/, score: 2 },
			// Penalizaciones
			{ pattern: /pinterest|tiktok|facebook|instagram/, score: -8 },
			{ pattern: /\/(?:tag|tags|category|categories)\//, score: -3 },
			{ pattern: /[?&](?:utm_|fbclid|gclid|ref=)/, score: -2 },
		] as ReadonlyArray<{ pattern: RegExp; score: number }>,
	},
};

const SNOWFLAKE_REGEX = /^\d{17,20}$/;

const validateConfig = (): void => {
	const errors: string[] = [];

	const checkId = (path: string, value: string): void => {
		if (!SNOWFLAKE_REGEX.test(value)) {
			errors.push(`${path}: expected a 17-20 digit Discord ID, got "${value}"`);
		}
	};

	checkId("GUILD_ID", CONFIG.GUILD_ID);
	checkId("EMOJIS.PEPEDOWN", CONFIG.EMOJIS.PEPEDOWN);

	for (const [key, value] of Object.entries(CONFIG.ROLES)) {
		// EVERYONE is a sentinel: the auth middleware treats "" as a bypass.
		if (key === "EVERYONE") {
			if (value !== "") {
				errors.push(
					`ROLES.EVERYONE: must stay "" (auth bypass sentinel), got "${value}"`,
				);
			}
			continue;
		}
		checkId(`ROLES.${key}`, value);
	}

	for (const [key, value] of Object.entries(CONFIG.RESTRICTIONS)) {
		checkId(`RESTRICTIONS.${key}`, value);
	}
	for (const [key, value] of Object.entries(CONFIG.CHANNELS)) {
		checkId(`CHANNELS.${key}`, value);
	}
	for (const [key, value] of Object.entries(CONFIG.CATEGORIES)) {
		checkId(`CATEGORIES.${key}`, value);
	}

	CONFIG.AUTO_THREAD_CHANNELS.forEach((id, i) => {
		checkId(`AUTO_THREAD_CHANNELS[${i}]`, id);
	});
	CONFIG.REP_TIERS.forEach((tier, i) => {
		checkId(`REP_TIERS[${i}].roleId`, tier.roleId);
	});
	checkId("OTHER.DISBOARD_ID", CONFIG.OTHER.DISBOARD_ID);

	// Each entry is either a custom emoji ID or a unicode emoji.
	CONFIG.MEMES_REACTIONS.forEach((emoji, i) => {
		if (!SNOWFLAKE_REGEX.test(emoji) && (!emoji || /^\d+$/.test(emoji))) {
			errors.push(
				`MEMES_REACTIONS[${i}]: expected a 17-20 digit emoji ID or a unicode emoji, got "${emoji}"`,
			);
		}
	});

	if (errors.length) {
		throw new Error(`Invalid CONFIG values:\n${errors.join("\n")}`);
	}
};

validateConfig();

const Envscheme = z.object({
	POSTGRES_URL: z.string(),
	BOT_TOKEN: z.string(),
	PUBLIC_KEY: z.optional(z.string()),
	PORT: z.coerce.number().default(4444),
});
type Env = z.infer<typeof Envscheme>;

const Environment = (): Env => {
	const result = Envscheme.safeParse(process.env);
	if (!result.success) {
		const errorMessages = result.error.issues.map(
			(issue) => `Field ${issue.path.join(".")} | Error ${issue.message}`,
		);
		throw new Error(`Invalid Environment Variables:\n${errorMessages}`);
	}
	return result.data;
};

export const env = Environment() as Env;
