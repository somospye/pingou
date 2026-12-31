import { CONFIG } from "@/config";
import { pingouRepository } from "@/repositories/pingouRepository";
import { buildSystemPrompt, formatConversation } from "./context";
import {
	type AssistantMessage,
	type ChatMessage,
	type Effort,
	type ImagePart,
	LlmError,
	llm,
	shortError,
	type ToolCall,
} from "./llm";
import { BOT_NAME, EXPERT_ANCHOR } from "./prompts";
import { VOSEO } from "./style";
import {
	FINAL_TOOLS,
	INFO_TOOLS,
	runTool,
	sendMessage,
	TOOL_LINE,
	type TurnState,
	toolsFor,
} from "./tools";
import type { ChatPort, Incoming, IncomingFile } from "./types";
import { anchor } from "./voice";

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
const ASKS_CODE =
	/\b(hazme|haz|h[aá]game|escribe|escr[ií]beme|dame|p[aá]same|arma|armame|genera|crea|cr[eé]ame|programa|progr[aá]mame)\b.{0,40}\b(c[oó]digo|script|api|crud|programa|funci[oó]n|clase|bot|servidor|p[aá]gina|componente|endpoint|ejemplo)/i;

/**
 * Pedidos que necesitan una herramienta sí o sí. Si el modelo intenta
 * responder sin usarla, el mensaje se frena una vez y se le pide que la use.
 */
const GATES: Array<{
	when: (text: string) => boolean;
	tools: string[];
	say: string;
}> = [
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
		say: "No se envió: te preguntaron por algo que se dijo antes. Búscalo primero con buscar_historial y responde con lo que encuentres; si no está, es que no te mencionaron y no te llegó.",
	},
	{
		// Le piden que lo llame de cierta forma
		when: (t) => ASKS_NICKNAME.test(t),
		tools: ["recordar"],
		say: "No se envió: te pidieron que los llames de cierta forma. Guárdalo primero con recordar (es algo de esa persona, no del server) y después responde.",
	},
	{
		// Le piden que se acuerde de algo del server (chiste interno, costumbre)
		when: (t) =>
			ASKS_MEMORY.test(t) && SERVER_WIDE.test(t) && !ASKS_NICKNAME.test(t),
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
		say: "No se envió: te preguntaron por canales o reglas del server. Míralos primero con info_server y responde con lo que dice (las reglas no las puedes leer: manda a su canal).",
	},
	{
		// Le piden que recomiende un curso, libro o recurso
		when: (t) =>
			(/(recomi[eé]nd|recomendaci|d[oó]nde (aprendo|aprender|estudio|estudiar))/i.test(
				t,
			) &&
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
 * A veces el modelo escribe una herramienta como texto (`reaccionar: "🔥"`) en
 * vez de usarla: esas líneas no van al chat.
 */
function withoutToolLines(text: string): string {
	return text
		.split("\n")
		.filter((line) => !TOOL_LINE.test(line))
		.join("\n")
		.trim();
}

/** Imágenes y archivos recientes por id de mensaje. */
export type RecentMedia = ReadonlyMap<
	string,
	{ images: string[]; files: IncomingFile[] }
>;

export interface AgentRequest {
	port: ChatPort;
	message: Incoming;
	/** Posición del mensaje en el historial: lo de después no lo ve. */
	n: number;
	/** Qué pasó: lo mencionaron, le respondieron... */
	situation: string;
	/** Mensaje largo, con código o archivos: piensa más antes de contestar. */
	hard: boolean;
	media: RecentMedia;
}

export interface AgentResult {
	/** Contestó algo (texto, archivo, reacción...). */
	acted: boolean;
	toolsUsed: string[];
	/** Llamadas al modelo en el turno. */
	steps: number;
	/** Por qué no pudo terminar, si falló. */
	error?: unknown;
}

/** Arma el turno: sistema, charla, archivos, situación y recordatorio final. */
async function buildTurn(req: AgentRequest) {
	const { message: m, port, media } = req;
	const { MAX_MESSAGES, CONTEXT_HOURS } = CONFIG.AI.HISTORY;
	const rows = await pingouRepository.recentMessages(
		m.channelId,
		req.n,
		new Date(Date.now() - CONTEXT_HOURS * 3_600_000),
		MAX_MESSAGES,
	);
	const { text, refs } = await formatConversation(rows);
	const human = rows.filter((row) => !row.isBot);
	const system = await buildSystemPrompt({
		message: m,
		rows,
		emojis: await port.listEmojis(m.channelId),
		vos: human.some((r) => r.userId === m.authorId && VOSEO.test(r.content)),
	});

	// Archivos e imágenes de la charla que está viendo, los más nuevos
	const fileBlocks: string[] = [];
	const images: ImagePart[] = [];
	const imageRefs: string[] = [];
	for (const [ref, row] of [...refs].reverse()) {
		const attached = media.get(row.id);
		for (const file of attached?.files ?? []) {
			if (fileBlocks.length >= 2) break;
			fileBlocks.unshift(
				`<archivo nombre="${file.name}" mensaje="#${ref}">\n${file.text}\n</archivo>`,
			);
		}
		for (const url of attached?.images ?? []) {
			if (images.length >= CONFIG.AI.ATTACHMENTS.MAX_IMAGES) break;
			images.push({ type: "image_url", image_url: { url } });
			imageRefs.push(`#${ref}`);
		}
	}

	// Primera vez que habla en un post de un foro: respuesta de experto
	const expert = !!m.thread?.isForum && !rows.some((row) => row.isBot);
	const user = [
		`<conversacion canal="${m.isDm ? "DM" : `#${m.channelName}`}">\n${text}\n</conversacion>`,
		fileBlocks.length &&
			`<archivos_adjuntos>\n${fileBlocks.join("\n")}\n</archivos_adjuntos>`,
		`<situacion>\n${req.situation}\n</situacion>`,
		// Va al final: es lo último que lee antes de responder
		expert ? EXPERT_ANCHOR : anchor(m.channelName),
		images.length &&
			`(Imágenes adjuntas, en orden: ${imageRefs.join(", ")}. Míralas antes de responder.)`,
	]
		.filter(Boolean)
		.join("\n\n");

	const messages: ChatMessage[] = [
		{ role: "system", content: system },
		{
			role: "user",
			content: images.length ? [{ type: "text", text: user }, ...images] : user,
		},
	];
	const state: TurnState = {
		port,
		message: m,
		refs,
		sentIds: [],
		sentTexts: [],
		sentFile: false,
		reacted: false,
		toolsUsed: [],
		splitLines: !expert,
		allowVos: human.some((row) => VOSEO.test(row.content)),
		vosWarnings: 0,
		repeatWarned: false,
	};
	return { messages, state, expert };
}

/** Le hicieron una pregunta (no un "gracias" ni un comentario). */
function isQuestion(text: string): boolean {
	const clean = text.replaceAll(`@${BOT_NAME}`, "").trim();
	return (
		clean.includes("?") ||
		/^[¿, ]*(qu[eé]|c[oó]mo|cu[aá]l|cu[aá]ndo|d[oó]nde|por qu[eé]|qui[eé]n)(?!\p{L})/iu.test(
			clean,
		)
	);
}

/**
 * Un turno del agente: el modelo lee la charla y actúa con herramientas
 * (hablar, reaccionar, buscar, recordar...) hasta que contesta.
 */
export async function runAgent(req: AgentRequest): Promise<AgentResult> {
	const { messages, state, expert } = await buildTurn(req);
	const asked = req.message.content;
	const wantsCode = ASKS_CODE.test(asked);
	const wantsAnswer = isQuestion(asked);
	const effort: Effort = req.hard || expert || wantsCode ? "hard" : "normal";
	const gated = new Set<number>();
	const reminded = new Set<"code" | "memory" | "answer">();
	const acted = () => state.sentIds.length > 0 || state.reacted;
	const sentCode = () =>
		state.sentFile || state.sentTexts.some((text) => text.includes("```"));
	let retried = false;
	// En el paso anterior se frenó algún mensaje y falta que lo mande corregido
	let rejected = false;
	let steps = 0;
	let error: unknown;

	for (let step = 0; step < CONFIG.AI.MAX_STEPS; step++) {
		// En el último paso solo puede contestar
		const lastStep = step === CONFIG.AI.MAX_STEPS - 1;
		if (lastStep) {
			messages.push({
				role: "user",
				content:
					"(Ya consultaste suficiente. Responde ahora con lo que tienes, aunque sea incompleto.)",
			});
		}

		let reply: AssistantMessage;
		steps++;
		try {
			reply = await llm.complete(
				req.message.authorId,
				effort,
				messages,
				toolsFor(lastStep),
			);
			error = undefined;
		} catch (err) {
			error = err;
			console.warn(`[ai] falló el modelo: ${shortError(err)}`);
			// Si todavía no contestó (o falta el código que prometió), espera un
			// poco y prueba una vez más
			const pending = !acted() || (reminded.has("code") && !sentCode());
			const permanent = err instanceof LlmError && err.permanent;
			if (!pending || permanent || retried) break;
			retried = true;
			step--;
			await Bun.sleep(5_000);
			continue;
		}

		const calls = reply.tool_calls ?? [];
		const names = calls.map((call) => call.function.name);
		// Si en la misma tanda consulta algo y además habla, primero tiene que
		// leer lo que consultó: si no, responde antes de saber
		const consulting = names.some((name) => INFO_TOOLS.has(name));

		// Lo que escribe es su mensaje, salvo que ya haya contestado: entonces
		// solo cuenta si corrige uno que se frenó o trae el código que faltaba
		const text = withoutToolLines(reply.content ?? "");
		const owesCode = reminded.has("code") && !sentCode();
		const speaks: boolean =
			!!text &&
			!consulting &&
			(!state.sentIds.length || rejected || (owesCode && text.includes("```")));
		if (!calls.length && !speaks) break;

		messages.push({
			role: "assistant",
			// Lo que no se mandó no queda: si lo ve, cree que ya lo dijo
			content: speaks ? text : null,
			...(calls.length ? { tool_calls: calls } : {}),
		});

		// Le pidieron algo que necesita una herramienta y no la usó
		const used = new Set([...state.toolsUsed, ...names]);
		const gateIndex = GATES.findIndex(
			(gate, i) =>
				!gated.has(i) &&
				gate.when(asked) &&
				!gate.tools.some((tool) => used.has(tool)),
		);
		const answers = calls.filter((call) => FINAL_TOOLS.has(call.function.name));
		const answered = speaks || answers.length > 0;
		const gate = lastStep || !answered ? undefined : GATES[gateIndex];
		if (gate) gated.add(gateIndex);

		const run = async (call: ToolCall) => {
			const { name, arguments: args } = call.function;
			const result = await runTool(name, args, state);
			messages.push({ role: "tool", tool_call_id: call.id, content: result });
			return result;
		};
		// Primero guarda o consulta, después habla y al final lo demás
		for (const call of calls) if (!answers.includes(call)) await run(call);

		let problem: string = gate?.say ?? "";
		if (consulting) {
			problem =
				"No se envió: primero lee el resultado de lo que consultaste y responde después con eso.";
		}
		let textProblem = "";
		if (speaks) {
			if (!problem) problem = (await sendMessage(state, text)) ?? "";
			textProblem = problem;
		}
		for (const call of answers) {
			if (problem) {
				const content = textProblem
					? "No se envió: corrige primero tu mensaje y después haz esto otra vez."
					: problem;
				messages.push({ role: "tool", tool_call_id: call.id, content });
				continue;
			}
			const result = await run(call);
			if (/^(No se envió|Error)/.test(result)) problem = result;
		}
		if (textProblem) {
			messages.push({ role: "user", content: `(${textProblem})` });
		}
		rejected = !!problem;
		if (!answered || rejected || !acted()) continue;

		// Contestó: antes de cerrar, se revisa que no haya dejado algo a medias
		const remind = (what: "code" | "memory" | "answer", content: string) => {
			reminded.add(what);
			messages.push({ role: "user", content });
		};
		if (wantsCode && !sentCode() && !reminded.has("code")) {
			remind(
				"code",
				"(Te pidieron código y todavía no lo mandaste. Mándalo ahora: si es largo, con enviar_archivo; si es corto, en un bloque de código. No vuelvas a explicar lo que vas a hacer. Si no puedes hacerlo sin que te aclaren algo y ya lo preguntaste, no mandes nada más.)",
			);
			continue;
		}
		const saved = ["recordar", "nota_personal", "recordatorio"].some((name) =>
			state.toolsUsed.includes(name),
		);
		const claimsMemory = state.sentTexts.some((t) => CLAIMS_MEMORY.test(t));
		if (claimsMemory && !saved && !reminded.has("memory")) {
			remind(
				"memory",
				"(Dijiste que lo anotaste o que te vas a acordar, pero no lo guardaste. Guárdalo ahora con recordar o nota_personal, sin escribir nada más.)",
			);
			continue;
		}
		const consulted = state.toolsUsed.some((name) => INFO_TOOLS.has(name));
		if (
			wantsAnswer &&
			consulted &&
			!state.sentIds.length &&
			!reminded.has("answer")
		) {
			remind(
				"answer",
				"(Te hicieron una pregunta y consultaste, pero todavía no respondiste nada en el chat. Responde ahora con lo que encontraste.)",
			);
			continue;
		}
		break;
	}

	return { acted: acted(), toolsUsed: state.toolsUsed, steps, error };
}
