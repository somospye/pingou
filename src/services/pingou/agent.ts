import { CONFIG } from "@/config";
import { getChannel } from "./channels";
import { buildSystemPrompt, formatConversation, peopleIn } from "./context";
import { type Chain, type ChatMessage, type ImagePart, type LlmClient, shortError } from "./llm";
import { addNote } from "./memory";
import { nowMs, type PingouContext } from "./settings";
import { VOSEO } from "./style";
import { FINAL_TOOLS, INFO_TOOLS, runTool, type TurnState, toolsFor } from "./tools";
import type { ChatPort, IncomingFile } from "./types";
import { anchor, guessSituation } from "./voice";

// Algo personal que vale la pena recordar aunque el modelo se olvide de guardarlo
const PERSONAL_NEWS =
	/\b(me (aceptaron|contrataron|ech[oa]ron|mud[eé]|cas[eé]|recib[ií]|gradu[eé])|consegu[ií] (mi|un|el|la)|empiezo (el|a|en)|entro (a|en|el)|estudio|trabajo (en|como|de)|soy (de|estudiante|dev|programador|desarrollador)|tengo (\d+ años|un hijo|una hija)|cumplo|aprob[eé]|reprob[eé])\b/i;

// Dice que lo anotó o que se va a acordar
const CLAIMS_MEMORY =
	/\b(anotado|lo anoto|lo anot[eé]|me voy a acordar|me lo apunto|lo guardo|lo guard[eé]|lo tengo en cuenta|no me olvido|queda anotado)\b/i;

// Cosas que se recomiendan y conviene buscar antes de nombrar
const RESOURCE =
	/\b(curso|cursos|libro|libros|tutorial|tutoriales|recurso|recursos|documentaci[oó]n|canal de youtube|youtuber|bootcamp|roadmap|p[aá]gina para|sitio para|web para|para aprender)\b/i;
// Le piden que se acuerde de algo
const ASKS_MEMORY =
	/(acu[eé]rdate|recuerda que|no te olvides|anota que|ten en cuenta que|desde hoy|de ahora en adelante|a partir de ahora|desde ahora)/i;
// Le piden que lo llame de cierta forma: es algo de esa persona, aunque nombre al server
const ASKS_NICKNAME =
	/(?<!\p{L})(ll[aá]m[ae]me|ap[oó]d[ae]me|(dime|decime)\s+as[ií])(?!\p{L})|(?<!\p{L})(dime|decime)\s+["«]/iu;
// ...y es algo del server, no de quien lo dice
const SERVER_WIDE =
	/(server|servidor|chiste interno|en este (canal|grupo)|aqu[ií] (todos|odiamos|amamos|somos|nadie|no)|ac[aá] (todos|odiamos|amamos|somos|nadie|no)|todos (aqu[ií]|ac[aá]))/i;

// Le están pidiendo que escriba código (no que explique algo)
export const ASKS_CODE =
	/\b(hazme|haz|h[aá]game|escribe|escr[ií]beme|dame|p[aá]same|arma|armame|genera|crea|cr[eé]ame|programa|progr[aá]mame)\b.{0,40}\b(c[oó]digo|script|api|crud|programa|funci[oó]n|clase|bot|servidor|p[aá]gina|componente|endpoint|ejemplo)/i;

/**
 * Pedidos que necesitan una herramienta sí o sí. Si el modelo intenta
 * responder sin usarla, el mensaje se frena una vez y se le pide que la use.
 */
export const GATES: Array<{ when: (text: string) => boolean; tools: string[]; say: string }> = [
	{
		// Pregunta qué hace un código concreto
		when: (t) =>
			/(```|;|\{|\}|print\(|console\.log|def |int main|=>)/.test(t) &&
			/(qu[eé] (imprime|devuelve|sale|da|muestra|retorna)|compila|funciona|da error|output|resultado)/i.test(
				t,
			),
		tools: ["ejecutar_codigo"],
		say: "No se envió: te preguntaron qué hace ese código. Ejecútalo primero con ejecutar_codigo y responde con la salida real.",
	},
	{
		// Pregunta por algo que se dijo antes
		when: (t) =>
			/(te acuerdas|te acordás|recuerdas|qu[eé] (te |me |le |nos )?dijo|lo que (te |me |le |nos )?dijo|la otra vez|hace unos d[ií]as|la semana pasada|ayer dijo)/i.test(
				t,
			),
		tools: ["buscar_historial"],
		say: "No se envió: te preguntaron por algo que se dijo antes. Búscalo primero con buscar_historial y responde con lo que encuentres.",
	},
	{
		// Le piden que lo llame de cierta forma
		when: (t) => ASKS_NICKNAME.test(t),
		tools: ["recordar"],
		say: "No se envió: te pidieron que los llames de cierta forma. Guárdalo primero con recordar (es algo de esa persona, no del server) y después responde.",
	},
	{
		// Le piden que se acuerde de algo del server (chiste interno, costumbre)
		when: (t) => ASKS_MEMORY.test(t) && SERVER_WIDE.test(t) && !ASKS_NICKNAME.test(t),
		tools: ["nota_personal"],
		say: "No se envió: te pidieron que te acuerdes de algo del server, no de una persona. Guárdalo primero con nota_personal y después responde.",
	},
	{
		// Le piden que se acuerde de algo de una persona
		when: (t) => ASKS_MEMORY.test(t) && !SERVER_WIDE.test(t),
		tools: ["recordar", "nota_personal"],
		say: "No se envió: te pidieron que te acuerdes de algo. Guárdalo primero (recordar si es de una persona, nota_personal si es del server o tuyo) y después responde.",
	},
	{
		// Le piden un recordatorio con fecha o plazo
		when: (t) =>
			/(recu[eé]rda(me|nos|le)|av[ií]sa(me|nos|le))\b.{0,60}\b(en \d+|en (una|un|media|dos|tres)|dentro de|a las|a la una|mañana|pasado|hoy|esta (tarde|noche)|el (lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo))/i.test(
				t,
			),
		tools: ["recordatorio"],
		say: "No se envió: te pidieron un recordatorio. Prográmalo primero con recordatorio (para un día y hora usa dia y hora) y después confirma.",
	},
	{
		// Pregunta por canales o reglas del server
		when: (t) =>
			/(d[oó]nde (pregunto|pongo|publico|subo|comparto|pido|se pregunta|puedo (preguntar|poner|publicar|compartir))|(qu[eé]|en qu[eé]|cu[aá]l) canal|reglas del (server|servidor|discord)|cu[aá]les son las reglas)/i.test(
				t,
			),
		tools: ["info_server"],
		say: "No se envió: te preguntaron por canales o reglas del server. Míralos primero con info_server y responde con lo que dice.",
	},
	{
		// Le piden que recomiende un curso, libro o recurso
		when: (t) =>
			(/(recomi[eé]nd|recomendaci|d[oó]nde (aprendo|aprender|estudio|estudiar))/i.test(t) &&
				RESOURCE.test(t)) ||
			/(qu[eé]|cu[aá]l(es)?|alg[uú]n[ao]?|un buen|una buena) (\S+ )?(curso|libro|tutorial|recurso|bootcamp|roadmap|canal de youtube)/i.test(
				t,
			),
		tools: ["buscar_web", "leer_url"],
		say: "No se envió: vas a recomendar cursos o recursos. Búscalos primero con buscar_web para dar nombres y links reales, y responde con lo que encuentres.",
	},
	{
		// Le piden abrir un hilo
		when: (t) =>
			/\b(abre|abr[ií]|crea|cre[aá]|haz|hac[eé]|arma|arm[aá]|monta|inicia)(me|nos)? (un|el) hilo\b/i.test(
				t,
			),
		tools: ["crear_hilo"],
		say: "No se envió: te pidieron abrir un hilo. Créalo con crear_hilo y escribe ahí el primer mensaje, en vez de solo contestar en el canal.",
	},
	{
		// Le piden una encuesta
		when: (t) =>
			/\b(haz|hac[eé]|crea|cre[aá]|arma|arm[aá]|monta|lanza|pon|abre|abr[ií])(me|nos)? (una|la) encuesta\b/i.test(
				t,
			),
		tools: ["crear_encuesta"],
		say: "No se envió: te pidieron una encuesta. Créala con crear_encuesta y después, si quieres, comenta algo corto.",
	},
];

/**
 * A veces el modelo escribe las herramientas como texto ("en #32" y
 * `enviar_mensaje: "hola"`) en vez de usarlas. Se rescatan los mensajes y a
 * quién responde; el resto de ese texto nunca se manda. Devuelve null si el
 * texto no tiene herramientas escritas.
 */
export function toolsWrittenAsText(text: string): { texts: string[]; replyRef?: number } | null {
	if (!/\b(enviar_mensaje|reaccionar|quedarse_callado|responder_a)\b/.test(text)) return null;
	const texts: string[] = [];
	let replyRef: number | undefined;
	for (const line of text.split("\n")) {
		const ref = line.match(/^\s*(?:en|responder_a|responde a)\s*[:=]?\s*#?(\d+)\s*$/i);
		if (ref) {
			replyRef ??= Number(ref[1]);
			continue;
		}
		const arg = line.match(/\benviar_mensaje\s*[:(]\s*(.+?)\s*\)?\s*$/)?.[1]?.trim();
		if (!arg) continue;
		try {
			const parsed: unknown = JSON.parse(arg);
			if (typeof parsed === "string") texts.push(parsed);
			else if (typeof parsed === "object" && parsed && "texto" in parsed) {
				texts.push(String(parsed.texto));
			}
			continue;
		} catch {
			// No es JSON: texto entre comillas o suelto
		}
		texts.push(arg.replace(/^["“«]|["”»]$/g, "").trim());
	}
	return { texts: texts.filter(Boolean), replyRef };
}

/** Lo último que lee antes de contestar un post nuevo del foro. */
const EXPERT_ANCHOR = `<recuerda>
- aquí no eres uno más del chat: eres quien sabe del tema. Escribe claro y cuidado, con mayúsculas y puntuación normales, sin jerga, sin chistes y sin emojis
- corto pero completo: primero la causa o la respuesta directa, después los pasos concretos (comandos, código o configuración exacta)
- no afirmes nada que no hayas comprobado: si hay versiones, errores, librerías o links de por medio, investiga antes (buscar_web, leer_url, leer_github, version_paquete, ejecutar_codigo)
- si falta un dato clave para resolverlo, dilo y pide exactamente ese dato
- todo en un solo mensaje (si es mucho código, enviar_archivo)
</recuerda>`;

export interface AgentRequest {
	port: ChatPort;
	channelId: string;
	channelName: string;
	isDM: boolean;
	/** Por qué se despierta: le hablaron, o se calló el canal y puede aportar. */
	situation: string;
	styleHint?: string;
	/** Post nuevo del foro: respuesta de experto, en un solo mensaje y sin jerga. */
	expert?: boolean;
	/** Preguntas difíciles: más tiempo para pensar. */
	hard?: boolean;
	/** Imágenes de los últimos mensajes: id del mensaje → data URLs. */
	images?: Map<string, string[]>;
	/** Archivos de texto de los últimos mensajes: id del mensaje → archivos. */
	files?: Map<string, IncomingFile[]>;
}

export interface ToolCallLog {
	name: string;
	args: string;
	result: string;
}

export interface AgentResult {
	action: "message" | "reaction" | "silence";
	sentIds: string[];
	reactedTo: string | null;
	model: string | null;
	/** Llamadas al modelo en el turno. */
	steps: number;
	toolsUsed: string[];
	/** Cada llamada a una tool con lo que devolvió (para pruebas). */
	calls: ToolCallLog[];
}

/** Arma el mensaje del turno: resumen, charla, archivos, situación y ancla. */
async function buildTurn(ctx: PingouContext, req: AgentRequest) {
	const channel = await getChannel(ctx, req.channelId);
	const inThread = channel.kind === "forum" || channel.kind === "thread";
	const rows = await ctx.repo.recentMessages(
		req.channelId,
		inThread ? CONFIG.AI.THREAD_HISTORY_SIZE : CONFIG.AI.HISTORY_SIZE,
	);
	// En un hilo siempre lee el primer mensaje: ahí está la pregunta
	if (inThread) {
		const first = await ctx.repo.firstMessage(req.channelId);
		if (first && !rows.some((row) => row.id === first.id)) rows.unshift(first);
	}
	const { text, refs } = await formatConversation(ctx, rows);
	const speaker = [...rows].reverse().find((m) => !m.isBot);
	const speakerUsesVos = rows.some(
		(m) => !m.isBot && m.authorId === speaker?.authorId && VOSEO.test(m.content),
	);
	const system = await buildSystemPrompt(ctx, {
		channel,
		isDM: req.isDM,
		people: await peopleIn(ctx, rows),
		dmAuthors: new Set(rows.filter((m) => !m.isBot).map((m) => m.authorId)),
		styleHint: req.styleHint,
		visibleFrom: rows[0]?.n,
		situation: guessSituation(rows),
		emojis: req.port.listEmojis?.(req.channelId),
		vos: speakerUsesVos,
	});
	const summary = channel.summary
		? `<resumen_anterior>\n${channel.summary}\n</resumen_anterior>\n\n`
		: "";
	const where = req.isDM ? "DM" : `#${req.channelName}`;
	// Archivos e imágenes de la charla que está viendo (los más nuevos)
	const fileBlocks: string[] = [];
	const imageParts: ImagePart[] = [];
	const imageRefs: string[] = [];
	for (const [ref, message] of [...refs].reverse()) {
		for (const file of req.files?.get(message.id) ?? []) {
			if (fileBlocks.length >= 2) break;
			fileBlocks.unshift(
				`<archivo nombre="${file.name}" mensaje="#${ref}">\n${file.text}\n</archivo>`,
			);
		}
		for (const url of req.images?.get(message.id) ?? []) {
			if (imageParts.length >= CONFIG.AI.ATTACHMENTS.MAX_IMAGES) break;
			imageParts.push({ type: "image_url", image_url: { url } });
			imageRefs.push(`#${ref}`);
		}
	}
	const files = fileBlocks.length
		? `\n\n<archivos_adjuntos>\n${fileBlocks.join("\n")}\n</archivos_adjuntos>`
		: "";
	// El ancla va al final: es lo último que lee antes de responder
	const user =
		`${summary}<conversacion canal="${where}">\n${text}\n</conversacion>${files}\n\n<situacion>\n${req.situation}\n</situacion>\n\n${req.expert ? EXPERT_ANCHOR : anchor(req.channelName)}`.trim();
	const messages: ChatMessage[] = [
		{ role: "system", content: system },
		{
			role: "user",
			content: imageParts.length
				? [
						{
							type: "text",
							text: `${user}\n\n(Imágenes adjuntas, en orden: ${imageRefs.join(", ")}. Míralas antes de responder.)`,
						},
						...imageParts,
					]
				: user,
		},
	];
	const state: TurnState = {
		port: req.port,
		channelId: req.channelId,
		channelName: req.channelName,
		isDM: req.isDM,
		refs,
		startedAt: nowMs(ctx),
		sentIds: [],
		reactedTo: null,
		silent: false,
		toolsUsed: [],
		seenUpTo: rows.at(-1)?.n ?? 0,
		allowVos: rows.some((m) => !m.isBot && VOSEO.test(m.content)),
		vosWarnings: 0,
		repeatWarned: false,
		sentTexts: [],
		sentFile: false,
		splitLines: !req.expert,
	};
	return { messages, state, rows };
}

/**
 * Loop del agente: el modelo lee el canal y actúa con tools (hablar,
 * reaccionar, buscar, recordar...) hasta terminar su turno.
 */
export async function runAgent(ctx: PingouContext, req: AgentRequest): Promise<AgentResult> {
	const { messages, state, rows } = await buildTurn(ctx, req);
	const llm: LlmClient = ctx.llm;
	const lastHuman = [...rows].reverse().find((m) => !m.isBot);
	const codeRequested = !!lastHuman && ASKS_CODE.test(lastHuman.content);
	const chain: Chain = req.hard || req.expert || codeRequested ? "hard" : "main";
	// Le hicieron una pregunta (no un "gracias" ni un comentario)
	const bot = ctx.settings.botName.toLowerCase();
	const asked =
		!!lastHuman &&
		(lastHuman.content.includes("?") ||
			new RegExp(
				`^(${bot}[, ]+)?(qu[eé]|c[oó]mo|cu[aá]l|cu[aá]ndo|d[oó]nde|por qu[eé]|qui[eé]n)\\b`,
				"i",
			).test(lastHuman.content.trim()));
	const available = new Set(toolsFor(ctx, req.port).map((t) => t.function.name));
	const gated = new Set<number>();
	const toolCalls: ToolCallLog[] = [];
	let model: string | null = null;
	let codeReminded = false;
	let memoryReminded = false;
	let answerReminded = false;
	let retriedAfterError = false;
	let steps = 0;

	for (let step = 0; step < CONFIG.AI.MAX_STEPS; step++) {
		// En el último paso solo puede actuar: hablar, reaccionar o callarse
		const lastStep = step === CONFIG.AI.MAX_STEPS - 1;
		if (lastStep && state.toolsUsed.some((t) => INFO_TOOLS.has(t))) {
			messages.push({
				role: "user",
				content:
					"(Ya buscaste suficiente. Responde ahora con lo que tienes, aunque sea incompleto, o quédate callado.)",
			});
		}
		let response: Awaited<ReturnType<LlmClient["complete"]>>;
		steps++;
		try {
			response = await llm.complete(chain, {
				messages,
				tools: toolsFor(ctx, req.port, lastStep),
				maxTokens: 3000,
				temperature: 0.8,
			});
		} catch (error) {
			// Si todavía no dijo nada (o el código prometido no salió), espera un
			// poco y prueba otra vez: tarde es mejor que dejar a alguien esperando
			const nothingDone = !state.sentIds.length && !state.reactedTo && !state.silent;
			const codePending =
				codeReminded && !state.sentFile && !state.sentTexts.some((t) => t.includes("```"));
			if ((nothingDone || codePending) && !retriedAfterError) {
				retriedAfterError = true;
				ctx.logger.warn({ error: shortError(error) }, "agent model failed, retrying in 20s");
				await ctx.sleep(20_000);
				step--;
				continue;
			}
			ctx.logger.warn({ error: shortError(error) }, "agent turn could not finish");
			break;
		}
		model = response.model;
		const message = response.message;
		const calls = (message.tool_calls ?? []).filter((call) => call.type === "function");

		if (!calls.length) {
			// Escribió texto sin usar enviar_mensaje: si todavía no hizo nada, se
			// toma como su mensaje (con tool_choice "auto" pasa a veces)
			const said = message.content?.trim() ?? "";
			const didSomething = state.sentIds.length || state.reactedTo || state.silent;
			const written = said ? toolsWrittenAsText(said) : null;
			if (written && !didSomething) {
				for (const [i, texto] of written.texts.entries()) {
					const args = JSON.stringify(
						i === 0 && written.replyRef ? { texto, responder_a: written.replyRef } : { texto },
					);
					const result = await runTool(ctx, "enviar_mensaje", args, state);
					toolCalls.push({ name: "enviar_mensaje", args, result });
				}
				break;
			}
			if (said && !didSomething && !/^paso\.?$/i.test(said)) {
				const args = JSON.stringify({ texto: said });
				const result = await runTool(ctx, "enviar_mensaje", args, state);
				toolCalls.push({ name: "enviar_mensaje", args, result });
				if (result.startsWith("No se envió")) {
					messages.push({ role: "assistant", content: said });
					messages.push({ role: "user", content: result });
					continue;
				}
			}
			break;
		}

		messages.push({ role: "assistant", content: message.content ?? null, tool_calls: calls });
		// Si en la misma tanda pide información y además habla, primero tiene que
		// leer lo que consultó: si no, responde antes de saber
		const asksInfo = calls.some((call) => INFO_TOOLS.has(call.function.name));
		const usedNow = new Set([...state.toolsUsed, ...calls.map((call) => call.function.name)]);
		// Si algo que quiso enviar se frenó (estilo, gate), tiene que poder corregirlo
		let rejected = false;
		for (const call of calls) {
			const name = call.function.name;
			// Le pidieron algo que necesita una herramienta y quiere responder sin usarla
			const gateIndex =
				FINAL_TOOLS.has(name) && lastHuman
					? GATES.findIndex(
							(gate, i) =>
								!gated.has(i) &&
								gate.tools.some((t) => available.has(t)) &&
								gate.when(lastHuman.content) &&
								!gate.tools.some((t) => usedNow.has(t)),
						)
					: -1;
			const gate = GATES[gateIndex];
			if (gate) {
				gated.add(gateIndex);
				messages.push({ role: "tool", tool_call_id: call.id, content: gate.say });
				rejected = true;
				continue;
			}
			if (asksInfo && FINAL_TOOLS.has(name) && name !== "quedarse_callado") {
				messages.push({
					role: "tool",
					tool_call_id: call.id,
					content:
						"No se envió: primero lee el resultado de lo que consultaste y responde después con eso.",
				});
				continue;
			}
			const result = await runTool(ctx, name, call.function.arguments, state);
			if (FINAL_TOOLS.has(name) && result.startsWith("No se envió")) rejected = true;
			toolCalls.push({ name, args: call.function.arguments, result });
			ctx.logger.debug({ tool: name, ok: !result.startsWith("Error") }, "agent tool");
			messages.push({ role: "tool", tool_call_id: call.id, content: result });
		}

		// Si ya actuó y no pidió información que tenga que leer, el turno terminó
		const acted = calls.some((call) => FINAL_TOOLS.has(call.function.name));
		const needsToRead = calls.some((call) => INFO_TOOLS.has(call.function.name));
		const didSomething = state.sentIds.length || state.reactedTo || state.silent;
		const done = acted && !needsToRead;
		// Le pidieron código y solo habló: se lo recuerda una vez antes de cerrar
		const sentCode = state.sentFile || state.sentTexts.some((t) => t.includes("```"));
		if (done && didSomething && codeRequested && !sentCode && !codeReminded && !state.silent) {
			codeReminded = true;
			messages.push({
				role: "user",
				content:
					"(Te pidieron código y todavía no lo mandaste. Mándalo ahora: si es largo, con enviar_archivo; si es corto, en un bloque de código. No vuelvas a explicar lo que vas a hacer.)",
			});
			continue;
		}
		// Dijo que anotó o que se va a acordar pero no guardó nada: que lo guarde
		const claimsMemory = state.sentTexts.some((t) => CLAIMS_MEMORY.test(t));
		const saved = state.toolsUsed.includes("recordar") || state.toolsUsed.includes("nota_personal");
		if (done && claimsMemory && !saved && !memoryReminded) {
			memoryReminded = true;
			messages.push({
				role: "user",
				content:
					"(Dijiste que lo anotaste o que te vas a acordar, pero no lo guardaste. Guárdalo ahora con recordar o nota_personal, sin volver a escribir en el chat.)",
			});
			continue;
		}
		// Consultó algo para una pregunta y cerró sin escribir: que responda
		const consulted = state.toolsUsed.some((t) => INFO_TOOLS.has(t));
		if (done && asked && consulted && !state.sentIds.length && !answerReminded) {
			answerReminded = true;
			messages.push({
				role: "user",
				content:
					"(Te hicieron una pregunta y consultaste, pero todavía no respondiste nada en el chat. Responde ahora con lo que encontraste.)",
			});
			continue;
		}
		if (done && didSomething && !rejected) break;
	}

	// Le contó algo personal importante y el modelo no lo guardó: se guarda tal cual
	if (
		lastHuman &&
		(lastHuman.mentionsBot || req.isDM) &&
		!state.toolsUsed.includes("recordar") &&
		PERSONAL_NEWS.test(lastHuman.content) &&
		!(await ctx.repo.isIgnored(lastHuman.authorId))
	) {
		const said = lastHuman.content
			.replace(/\s+/g, " ")
			.replace(/@\S+\s*/g, "")
			.slice(0, 160);
		await addNote(ctx, "user", `contó: "${said}"`, {
			ownerId: lastHuman.authorId,
			ownerName: lastHuman.authorName,
			private: req.isDM,
		});
	}

	return {
		action: state.sentIds.length ? "message" : state.reactedTo ? "reaction" : "silence",
		sentIds: state.sentIds,
		reactedTo: state.reactedTo,
		model,
		steps,
		toolsUsed: state.toolsUsed,
		calls: toolCalls,
	};
}
