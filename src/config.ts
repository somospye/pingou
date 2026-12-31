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
	// Un código con botones cada día en CHANNELS.CHAT_PROGRAMADORES, sin IA. Las
	// preguntas están en src/services/miniChallenges/questions.ts
	MINI_CHALLENGES: {
		// Hora a la que sale, de 0 a 23, en esta zona horaria
		HOUR: 12,
		TIME_ZONE: "America/Bogota",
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
	// IA de Pingou (src/services/pingou). Solo contesta cuando lo mencionan o le
	// responden: no usa el intent de Message Content.
	AI: {
		BASE_URL: "https://openrouter.ai/api/v1",
		// Proveedores de OpenRouter en orden de preferencia. Todos aceptan
		// imágenes y no guardan lo que reciben; no se usa ninguno fuera de la lista.
		PROVIDERS: ["wafer", "cohere", "baseten", "deepinfra"],
		// Cuánto piensa el modelo. HARD se usa con código, errores, archivos y
		// posts de foro. El razonamiento cuenta dentro de MAX_TOKENS.
		EFFORT: {
			normal: { REASONING: "low", MAX_TOKENS: 3_000, TIMEOUT_MS: 60_000 },
			hard: { REASONING: "high", MAX_TOKENS: 8_000, TIMEOUT_MS: 120_000 },
		},
		// Llamadas al modelo como máximo por turno, a la vez y por minuto
		MAX_STEPS: 6,
		MAX_PARALLEL: 4,
		MAX_PER_MINUTE: 30,
		// Mensajes que contesta por persona, por canal y en total. Los hilos y los
		// posts de un foro cuentan para el canal donde están.
		RATE_LIMITS: {
			USER: [
				{ MAX: 5, MINUTES: 1 },
				{ MAX: 30, MINUTES: 60 },
				{ MAX: 100, MINUTES: 24 * 60 },
			],
			CHANNEL: [
				{ MAX: 10, MINUTES: 1 },
				{ MAX: 100, MINUTES: 60 },
			],
			TOTAL: [{ MAX: 20, MINUTES: 1 }],
			// Encuestas que crea a pedido de cada persona
			POLLS: { MAX: 1, MINUTES: 60 },
		},
		// Cuántos días se guarda lo que gastó cada persona (/ai-usage)
		USER_USAGE_DAYS: 30,
		// Zona horaria de los recordatorios y de la hora que ve en el chat
		TIME_ZONE: "America/Bogota",
		// Charlas con Pingou: cuántos mensajes del canal lee en cada turno, de
		// cuántas horas atrás, y a los cuántos días se borran. Cada usuario puede
		// borrar lo suyo con /olvidar.
		HISTORY: { MAX_MESSAGES: 25, CONTEXT_HOURS: 24, MAX_AGE_DAYS: 7 },
		ATTACHMENTS: {
			MAX_IMAGES: 3,
			MAX_IMAGE_BYTES: 5 * 1024 * 1024,
			MAX_TEXT_BYTES: 2 * 1024 * 1024,
			MAX_TEXT_CHARS: 12_000,
			MAX_AUDIO_BYTES: 25 * 1024 * 1024,
		},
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
	// IA: sin OPENROUTER_API_KEY queda apagada
	OPENROUTER_API_KEY: z.string().optional(),
	AI_MODEL: z.string().default("z-ai/glm-5.3-flash"),
	// Cada respuesta usa de 1 a 6 llamadas al modelo
	AI_DAILY_CALL_LIMIT: z.coerce.number().int().positive().default(800),
	// Carpeta con ejemplos.json (charlas de muestra para el tono). No va al repo
	AI_DATA_DIR: z.string().default("data/pingou"),
	// Opcionales: mejor búsqueda web, más cupo en GitHub y mensajes de voz
	TAVILY_API_KEY: z.string().optional(),
	GITHUB_TOKEN: z.string().optional(),
	GROQ_API_KEY: z.string().optional(),
});
type Env = z.infer<typeof Envscheme>;

const Environment = (): Env => {
	// Docker Compose pasa como "" las variables que no están puestas
	const defined = Object.fromEntries(
		Object.entries(process.env).filter(([, value]) => value !== ""),
	);
	const result = Envscheme.safeParse(defined);
	if (!result.success) {
		const errorMessages = result.error.issues.map(
			(issue) => `Field ${issue.path.join(".")} | Error ${issue.message}`,
		);
		throw new Error(`Invalid Environment Variables:\n${errorMessages}`);
	}
	return result.data;
};

export const env = Environment() as Env;
