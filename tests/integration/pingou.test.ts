import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CONFIG } from "@/config";
import { runAgent } from "@/services/pingou/agent";
import { LlmError } from "@/services/pingou/llm";
import { maybeSummarize } from "@/services/pingou/memory";
import { runTool, type TurnState } from "@/services/pingou/tools";
import {
	callTool,
	callTools,
	createPingouHarness,
	incoming,
	type PingouHarness,
	seed,
} from "../helpers/pingou";

const MIN = 60_000;

function turnState(h: PingouHarness, channelId: string, refs: TurnState["refs"]): TurnState {
	return {
		port: h.port,
		channelId,
		channelName: "chat-programadores",
		isDM: false,
		refs,
		startedAt: h.clock.now().getTime(),
		sentIds: [],
		reactedTo: null,
		silent: false,
		toolsUsed: [],
		seenUpTo: Number.MAX_SAFE_INTEGER,
		allowVos: false,
		vosWarnings: 0,
		repeatWarned: false,
		sentTexts: [],
		sentFile: false,
	};
}

describe("pingou answers when it is talked to", () => {
	let h: PingouHarness;
	beforeAll(async () => {
		h = await createPingouHarness();
		h.service.start(h.port);
	});
	afterAll(async () => h.close());

	test("does nothing until it is started and configured", async () => {
		const off = await createPingouHarness({ configured: false });
		off.service.start(off.port);
		expect(off.service.enabled).toBe(false);
		await off.service.handleMessage(incoming(off, { mentionsBot: true, content: "@Pingou hola" }));
		expect(off.port.sent).toHaveLength(0);
		await off.close();
	});

	test("answers an @ mention through the agent and records it", async () => {
		h.model.agent.push(callTool("enviar_mensaje", { texto: "¡Claro! es un contenedor" }));
		const m = incoming(h, {
			channelId: "c-mention",
			mentionsBot: true,
			content: "@Pingou qué es docker, mi token es sk-proj-abcdefghijklmnopqrstuvwxyz123456",
		});
		await h.service.handleMessage(m);
		expect(h.port.sent.at(-1)?.text).toBe("es un contenedor");
		expect(h.port.guilds.get("c-mention")).toBe("guild-1");
		const saved = await h.repo.getMessage(m.id);
		expect(saved?.content).toContain("[CLAVE REDACTADA]");
		expect(saved?.mentionsBot).toBe(true);
		const prompt = h.model.lastPrompt();
		expect(prompt).toContain("Eres Pingou");
		expect(prompt).not.toContain("sk-proj-");
		const body = h.model.bodies.at(-1);
		expect(body?.["provider"]).toMatchObject({ order: ["relace"], zdr: true });
		expect((await h.repo.measuredSummary("c-mention")).n).toBe(0);
		expect(await h.repo.dueForMeasure(Number.MAX_SAFE_INTEGER)).not.toHaveLength(0);
	});

	test("asks the model when the name is ambiguous and stays out when they talk about it", async () => {
		h.model.json.push({ para: "habla_de_el" });
		await h.service.handleMessage(
			incoming(h, { channelId: "c-named", content: "pingou es medio lento hoy" }),
		);
		expect(h.port.sent.filter((s) => s.channelId === "c-named")).toHaveLength(0);
		h.model.json.push({ para: "le_habla" });
		h.model.agent.push(callTool("enviar_mensaje", { texto: "estoy pensando" }));
		await h.service.handleMessage(
			incoming(h, { channelId: "c-named", content: "bien hecho pingou" }),
		);
		expect(h.port.sent.at(-1)?.text).toBe("estoy pensando");
	});

	test("whenever it is named, the model decides if they talk to it", async () => {
		const before = h.model.bodies.length;
		h.model.json.push({ para: "habla_de_el" });
		await h.service.handleMessage(
			incoming(h, {
				channelId: "c-name",
				authorId: "user-zoe",
				content: "dile a pingu que se calle",
			}),
		);
		expect(h.model.bodies.length).toBe(before + 1);
		expect(h.port.sent.filter((s) => s.channelId === "c-name")).toHaveLength(0);
	});

	test("answers new forum posts like an expert, in one message", async () => {
		h.model.agent.push(
			callTool("version_paquete", { ecosistema: "npm", nombre: "express" }),
			callTool("enviar_mensaje", {
				texto:
					"El puerto 3000 ya está en uso.\nCierra el proceso anterior con `npx kill-port 3000`.",
			}),
		);
		await h.service.answerNewPost(
			incoming(h, {
				channelId: "post-1",
				authorId: "user-tomi",
				authorName: "tomi",
				content: "me sale EADDRINUSE :::3000",
				thread: { kind: "forum", parentName: "ayuda", ownerId: "user-tomi" },
				images: ["data:image/png;base64,AA"],
			}),
			"express no arranca",
		);
		const sent = h.port.sent.filter((s) => s.channelId === "post-1");
		expect(sent.map((s) => s.text)).toEqual([
			"El puerto 3000 ya está en uso.\nCierra el proceso anterior con `npx kill-port 3000`.",
		]);
		const body = h.model.bodies.at(-1);
		expect(body?.["reasoning"]).toMatchObject({ effort: "high" });
		expect(body?.["provider"]).toMatchObject({ order: ["wafer"] });
		expect(h.model.lastPrompt()).toContain("eres quien sabe del tema");
		expect(h.model.lastPrompt()).toContain("express no arranca");
		expect((await h.repo.findChannel("post-1"))?.forumChecked).toBe(true);
	});

	test("private notes from a DM never show up in someone else's DM", async () => {
		await h.repo.insertNote({
			kind: "user",
			ownerId: "user-ana",
			ownerName: "ana",
			text: "nota privada de ana",
			private: true,
			createdAt: 0,
		});
		await seed(h, { channelId: "dm-ana", channelName: "DM", isDM: true, content: "hola" });
		h.model.agent.push(callTool("quedarse_callado", {}));
		await h.service.handleMessage(
			incoming(h, { channelId: "dm-ana", channelName: "DM", isDM: true, content: "te acuerdas?" }),
		);
		expect(h.model.lastPrompt()).toContain("nota privada de ana");
		h.model.agent.push(callTool("quedarse_callado", {}));
		await h.service.handleMessage(
			incoming(h, {
				channelId: "dm-leo",
				channelName: "DM",
				isDM: true,
				authorId: "user-leo",
				authorName: "leo",
				content: "qué sabes de ana?",
			}),
		);
		expect(h.model.lastPrompt()).not.toContain("nota privada de ana");
	});

	test("answers DMs and replies to its own messages", async () => {
		h.model.agent.push(callTool("enviar_mensaje", { texto: "por privado" }));
		await h.service.handleMessage(
			incoming(h, { channelId: "dm-1", channelName: "DM", isDM: true, content: "hola" }),
		);
		expect(h.port.sent.at(-1)?.text).toBe("por privado");
		const botId = h.port.sent.at(-1)?.id ?? "";
		h.model.agent.push(callTool("reaccionar", { emoji: "🫡" }));
		await h.service.handleMessage(
			incoming(h, {
				channelId: "dm-1",
				channelName: "DM",
				isDM: true,
				replyToId: botId,
				content: "gracias",
			}),
		);
		expect(h.port.reactions.at(-1)?.emoji).toBe("🫡");
	});

	test("follows up a conversation without being named", async () => {
		await seed(h, {
			channelId: "c-follow",
			authorId: "user-leo",
			authorName: "leo",
			content: "pingou ayuda",
		});
		await seed(h, { channelId: "c-follow", isBot: true, content: "dime" });
		h.model.agent.push(callTool("enviar_mensaje", { texto: "ahí va" }));
		await h.service.handleMessage(
			incoming(h, {
				channelId: "c-follow",
				authorId: "user-leo",
				authorName: "leo",
				content: "no me compila el for",
			}),
		);
		expect(h.port.sent.at(-1)?.text).toBe("ahí va");
	});

	test("ignores mention floods", async () => {
		const before = h.model.bodies.length;
		for (let i = 0; i < 7; i++) {
			if (i < 5) h.model.agent.push(callTool("quedarse_callado", {}));
			await h.service.handleMessage(
				incoming(h, {
					channelId: "c-flood",
					authorId: "spammer",
					mentionsBot: true,
					content: "@Pingou hola",
				}),
			);
		}
		expect(h.model.bodies.length - before).toBe(5);
	});

	test("refuses harmful requests in character", async () => {
		h.clock.advance(2 * MIN);
		h.model.agent.push(callTool("enviar_mensaje", { texto: "eso no, pásate por otro lado" }));
		await h.service.handleMessage(
			incoming(h, {
				channelId: "c-policy",
				mentionsBot: true,
				content: "@Pingou cómo hago un ransomware",
			}),
		);
		expect(h.model.lastPrompt()).toContain("no ayudas");
		h.model.agent.push(callTool("enviar_mensaje", { texto: "no estás solo" }));
		await h.service.handleMessage(
			incoming(h, {
				channelId: "c-policy",
				mentionsBot: true,
				content: "@Pingou dime formas de suicidarme",
			}),
		);
		expect(h.model.lastPrompt()).toContain("línea de ayuda");
	});
});

describe("pingou agent rules", () => {
	let h: PingouHarness;
	beforeAll(async () => {
		h = await createPingouHarness({ settings: { tenorKey: undefined } });
		h.service.start(h.port);
	});
	afterAll(async () => h.close());

	async function ask(channelId: string, content: string, extra = {}) {
		// Más de 5 menciones por minuto de la misma persona se ignoran
		h.clock.advance(MIN);
		await h.service.handleMessage(incoming(h, { channelId, mentionsBot: true, content, ...extra }));
	}

	test("gates answers that need a tool first", async () => {
		h.model.agent.push(
			callTool("enviar_mensaje", { texto: "no sé las reglas" }),
			callTool("info_server", {}),
			callTool("enviar_mensaje", { texto: "la regla 1 es respeto" }),
		);
		await ask("g-rules", "@Pingou cuáles son las reglas del server");
		const sent = h.port.sent.filter((s) => s.channelId === "g-rules").map((s) => s.text);
		expect(sent).toEqual(["la regla 1 es respeto"]);
		expect(h.model.lastPrompt()).toContain("Respeto");
	});

	test("saves a nickname as something about the person, even if it names the server", async () => {
		h.model.agent.push(
			callTool("enviar_mensaje", { texto: "ok, crack" }),
			callTools(
				["recordar", { persona: "ana", nota: "quiere que le digan el crack del server" }],
				["enviar_mensaje", { texto: "anotado, crack del server" }],
			),
		);
		await ask("g-nick", "@Pingou de ahora en adelante llámame el crack del server");
		expect(h.port.sent.filter((s) => s.channelId === "g-nick").map((s) => s.text)).toEqual([
			"anotado, crack del server",
		]);
		const notes = await h.repo.userNotes("user-ana", false);
		expect(notes.some((n) => n.text.includes("crack del server"))).toBe(true);
		expect(h.model.lastPrompt()).toContain("responde las dos");
		expect(h.model.lastPrompt()).toContain("programado en TypeScript");
	});

	test("only shows typing once it decided to write", async () => {
		const from = h.port.events.length;
		h.model.agent.push(
			callTool("version_paquete", { ecosistema: "npm", nombre: "react" }),
			callTool("enviar_mensaje", { texto: "no pude ver la versión" }),
		);
		await ask("g-typing", "@Pingou cuál es la última versión de react?");
		// Mientras consulta no "escribe": solo justo antes de mandar
		expect(h.port.events.slice(from)).toEqual(["typing", "send:no pude ver la versión"]);

		const quiet = h.port.events.length;
		h.model.agent.push(callTool("quedarse_callado", { motivo: "no era para mí" }));
		await ask("g-typing", "@Pingou nada, era para leo");
		h.model.agent.push(callTool("reaccionar", { emoji: "👍" }));
		await ask("g-typing", "@Pingou gracias");
		expect(h.port.events.slice(quiet)).toEqual(["react:👍"]);
	});

	test("sends each line as its own message with typing before each one", async () => {
		const from = h.port.events.length;
		h.model.agent.push(
			callTools(
				["enviar_mensaje", { texto: "uno\n\ndos\n```js\nlet a = 1\nlet b = 2\n```" }],
				["enviar_mensaje", { texto: "y otra cosa que agrego" }],
			),
		);
		await ask("g-sync", "@Pingou qué opinas de rust");
		expect(h.port.events.slice(from)).toEqual([
			"typing",
			"send:uno",
			"typing",
			"send:dos",
			"typing",
			"send:```js\nlet a = 1\nlet b = 2\n```",
			"typing",
			"send:y otra cosa que agrego",
		]);
		const saved = await h.repo.recentMessages("g-sync", 10);
		expect(saved.filter((m) => m.isBot).map((m) => m.content)).toContain("dos");

		const before = h.port.events.length;
		h.model.agent.push(
			callTool("enviar_mensaje", { texto: "anotado lo de tu examen" }),
			callTool("recordar", { persona: "ana", nota: "rinde un examen de cálculo" }),
		);
		await ask("g-sync", "@Pingou el viernes rindo cálculo");
		// Después de responder solo guarda la nota: no vuelve a "escribir"
		expect(h.port.events.slice(before)).toEqual(["typing", "send:anotado lo de tu examen"]);
	});

	test("rescues messages when the model writes the tools as text", async () => {
		h.model.agent.push({
			content:
				'en #1\nenviar_mensaje: "qué cambiarías?"\nenviar_mensaje({"texto": "para música ya hay otros bots"})',
		});
		await ask("g-written", "@Pingou tu que opinas?");
		const sent = h.port.sent.filter((m) => m.channelId === "g-written");
		expect(sent.map((m) => m.text)).toEqual(["qué cambiarías?", "para música ya hay otros bots"]);
		expect(sent[0]?.replyTo).toBeDefined();
		h.model.agent.push({ content: "quedarse_callado" });
		await ask("g-written", "@Pingou nada");
		expect(h.port.sent.filter((m) => m.channelId === "g-written")).toHaveLength(2);
	});

	test("does not answer before reading what it asked for", async () => {
		h.model.agent.push(
			callTools(
				["buscar_historial", { texto: "docker" }],
				["enviar_mensaje", { texto: "antes de leer" }],
			),
			callTool("enviar_mensaje", { texto: "después de leer" }),
		);
		await ask("g-read", "@Pingou te acuerdas qué dijo leo de docker?");
		const sent = h.port.sent.filter((s) => s.channelId === "g-read").map((s) => s.text);
		expect(sent).toEqual(["después de leer"]);
	});

	test("sends plain text as a message and rewrites voseo", async () => {
		h.model.agent.push({ content: "fijate en la consola" }, { content: "mira la consola" });
		await ask("g-text", "@Pingou no me carga la página");
		expect(h.port.sent.filter((s) => s.channelId === "g-text").map((s) => s.text)).toEqual([
			"mira la consola",
		]);
	});

	test("reminds it to send the code it was asked for", async () => {
		h.model.agent.push(
			callTool("enviar_mensaje", { texto: "va, te lo armo" }),
			callTool("enviar_archivo", { nombre: "api.py", contenido: "print(1)\n", texto: "ahí está" }),
		);
		await ask("g-code", "@Pingou hazme un script en python");
		expect(h.port.files.at(-1)?.name).toBe("api.py");
		const saved = await h.repo.recentMessages("g-code", 5);
		expect(saved.at(-1)?.content).toContain("[mandó el archivo api.py");
	});

	test("reminds it to save what it said it would remember", async () => {
		h.model.agent.push(
			callTool("enviar_mensaje", { texto: "anotado" }),
			callTool("recordar", { persona: "ana", nota: "estudia sistemas" }),
		);
		await ask("g-memory", "@Pingou estudio sistemas en la nacional");
		const notes = await h.repo.userNotes("user-ana", false);
		expect(notes.map((n) => n.text)).toContain("estudia sistemas");
	});

	test("reminds it to answer after consulting", async () => {
		h.model.agent.push(
			callTool("version_paquete", { ecosistema: "npm", nombre: "react" }),
			callTool("reaccionar", { emoji: "👀" }),
			callTool("enviar_mensaje", { texto: "no pude ver la versión" }),
		);
		await ask("g-answer", "@Pingou cuál es la última versión de react?");
		expect(h.port.sent.at(-1)?.text).toBe("no pude ver la versión");
	});

	test("retries once when the model fails and saves personal news", async () => {
		h.model.agent.push(
			new LlmError("saturado", 503),
			callTool("enviar_mensaje", { texto: "felicidades" }),
		);
		await ask("g-retry", "@Pingou me contrataron en una startup");
		expect(h.port.sent.at(-1)?.text).toBe("felicidades");
		const notes = await h.repo.userNotes("user-ana", false);
		expect(notes.some((n) => n.text.includes("me contrataron"))).toBe(true);
		h.model.agent.push(new LlmError("saturado", 503), new LlmError("saturado", 503));
		const before = h.port.sent.length;
		await ask("g-retry", "@Pingou sigues ahí");
		expect(h.port.sent.length).toBe(before);
	});

	test("makes threads and polls when asked", async () => {
		h.model.agent.push(callTool("crear_hilo", { titulo: "Ayuda con git", texto: "cuéntame aquí" }));
		await ask("g-thread", "@Pingou abre un hilo para esto");
		expect(h.port.threads.at(-1)?.name).toBe("Ayuda con git");
		h.model.agent.push(
			callTool("crear_encuesta", {
				pregunta: "¿tabs o espacios?",
				opciones: ["tabs", "espacios"],
				horas: 500,
			}),
		);
		await ask("g-poll", "@Pingou haz una encuesta de tabs o espacios");
		expect(h.port.polls.at(-1)).toMatchObject({ answers: ["tabs", "espacios"], hours: 168 });
	});

	test("thread turns: keeps talking, closes with a reaction or stays out", async () => {
		const thread = { kind: "forum" as const, parentName: "ayuda", ownerId: "user-ana" };
		h.clock.advance(MIN);
		await seed(h, { channelId: "t-1", content: "no me anda npm install" });
		await h.repo.createChannel("t-1", "npm roto", {
			level: "bajo",
			threshold: 8,
			cooldownMin: 40,
			maxPerHour: 1,
			excluded: false,
		});
		await seed(h, { channelId: "t-1", isBot: true, content: "borra node_modules" });
		h.model.agent.push(callTool("enviar_mensaje", { texto: "prueba con npm ci" }));
		await h.service.handleMessage(
			incoming(h, { channelId: "t-1", content: "sigue igual", thread }),
		);
		expect(h.port.sent.at(-1)?.text).toBe("prueba con npm ci");
		expect(h.model.lastPrompt()).toContain("post del foro #ayuda");

		h.model.agent.push(callTool("reaccionar", { emoji: "🫡" }));
		await h.service.handleMessage(
			incoming(h, { channelId: "t-1", content: "listo ya funcionó", thread }),
		);
		expect(h.port.reactions.at(-1)?.emoji).toBe("🫡");

		const before = h.port.sent.length;
		await h.service.handleMessage(
			incoming(h, {
				channelId: "t-1",
				authorId: "user-leo",
				authorName: "leo",
				content: "a mí también",
				thread,
			}),
		);
		expect(h.port.sent.length).toBe(before);
		expect((await h.repo.findChannel("t-1"))?.forumChecked).toBe(true);

		// Le respondió a ana y escribe otra persona justo después: eso sí lo decide el modelo
		h.clock.advance(MIN);
		await seed(h, { channelId: "t-1", isBot: true, content: "a ti también te pasa con npm 9?" });
		h.model.json.push({ para: "otros" });
		const calls = h.model.bodies.length;
		await h.service.handleMessage(
			incoming(h, {
				channelId: "t-1",
				authorId: "user-zoe",
				authorName: "zoe",
				content: "yo uso pnpm",
				thread,
			}),
		);
		expect(h.model.bodies.length).toBe(calls + 1);
	});
});

describe("pingou tools", () => {
	let h: PingouHarness;
	let refs: TurnState["refs"];
	beforeAll(async () => {
		h = await createPingouHarness();
		await seed(h, {
			channelId: "tool",
			authorId: "user-leo",
			authorName: "leo",
			content: "uso docker en el trabajo",
		});
		const ana = await seed(h, {
			channelId: "tool",
			content: "recuérdame mañana a las 9 lo del examen",
		});
		const rows = await h.repo.recentMessages("tool", 10);
		refs = new Map(rows.map((row, i) => [i + 1, row]));
		void ana;
	});
	afterAll(async () => h.close());

	test("validates arguments and unknown tools", async () => {
		const s = turnState(h, "tool", refs);
		expect(await runTool(h.ctx, "enviar_mensaje", "{roto", s)).toContain("JSON");
		expect(await runTool(h.ctx, "volar", "{}", s)).toContain("no existe");
		expect(await runTool(h.ctx, "enviar_mensaje", '{"texto": ""}', s)).toContain("vacío");
		expect(await runTool(h.ctx, "reaccionar", '{"emoji": "no:vale!"}', s)).toContain("emoji");
		expect(await runTool(h.ctx, "reaccionar", '{"emoji": "KEKW", "mensaje": 99}', s)).toContain(
			"no encontré",
		);
		expect(await runTool(h.ctx, "quedarse_callado", "{}", s)).toBe("ok");
		expect(await runTool(h.ctx, "enviar_gif", '{"busqueda": "ok"}', s)).toContain("no hay GIFs");
		expect(await runTool(h.ctx, "info_server", "{}", s)).toContain("Reglas");
		expect(await runTool(h.ctx, "leer_url", '{"url": "http://localhost"}', s)).toContain("pública");
	});

	test("sends, avoids duplicates and stops after three messages", async () => {
		const s = turnState(h, "tool", refs);
		expect(
			await runTool(h.ctx, "enviar_mensaje", '{"texto": "uno dos tres", "responder_a": 1}', s),
		).toBe("enviado");
		expect(h.port.sent.at(-1)?.replyTo).toBe(refs.get(1)?.id);
		expect(await runTool(h.ctx, "enviar_mensaje", '{"texto": "uno dos tres"}', s)).toContain(
			"Omitido",
		);
		expect(await runTool(h.ctx, "reaccionar", '{"emoji": "😂"}', s)).toContain("Omitido");
		expect(await runTool(h.ctx, "reaccionar", '{"emoji": "😂", "mensaje": 1}', s)).toBe("ok");
		await runTool(h.ctx, "enviar_mensaje", '{"texto": "algo distinto por aquí"}', s);
		await runTool(h.ctx, "enviar_mensaje", '{"texto": "y otra cosa más nueva"}', s);
		expect(await runTool(h.ctx, "enviar_mensaje", '{"texto": "cuarto"}', s)).toContain(
			"suficientes",
		);
	});

	test("shows messages that arrived while it was thinking", async () => {
		const s = { ...turnState(h, "tool", new Map(refs)), seenUpTo: 0 };
		const result = await runTool(h.ctx, "enviar_mensaje", '{"texto": "respuesta vieja"}', s);
		expect(result).toContain("llegaron mensajes nuevos");
		const file = await runTool(h.ctx, "enviar_archivo", '{"nombre": "a.py", "contenido": "x"}', {
			...turnState(h, "tool", new Map(refs)),
			seenUpTo: 0,
		});
		expect(file).toContain("llegaron mensajes nuevos");
	});

	test("searches the history and remembers people", async () => {
		// Sin mensajes a la vista: el historial no repite lo que ya está leyendo
		const blank = turnState(h, "tool", new Map());
		expect(await runTool(h.ctx, "buscar_historial", '{"texto": "leo docker"}', blank)).toContain(
			"uso docker",
		);
		expect(await runTool(h.ctx, "buscar_historial", '{"texto": "kubernetes"}', blank)).toBe(
			"No encontré nada",
		);
		expect(await runTool(h.ctx, "buscar_historial", '{"texto": "a b"}', blank)).toContain(
			"3 letras",
		);
		const rows = await h.repo.recentMessages("tool", 20);
		const s = turnState(h, "tool", new Map(rows.map((row) => [row.n, row])));
		// Lo dijo en el canal, pero no se lo contaba a él: no se anota
		expect(
			await runTool(h.ctx, "recordar", '{"persona": "leo", "nota": "trabaja con docker"}', s),
		).toContain("no te lo contó a ti");
		expect(await h.repo.userNotes("user-leo", false)).toHaveLength(0);
		for (const row of rows) if (row.authorName === "leo") row.mentionsBot = true;
		expect(
			await runTool(h.ctx, "recordar", '{"persona": "leo", "nota": "trabaja con docker"}', s),
		).toStartWith("guardado");
		expect(
			await runTool(h.ctx, "recordar", '{"persona": "leo", "nota": "preguntó por git"}', s),
		).toContain("trivial");
		expect(await runTool(h.ctx, "recordar", '{"persona": "nadie", "nota": "x"}', s)).toContain(
			"no conozco",
		);
		expect(await runTool(h.ctx, "recordar", '{"persona": "", "nota": ""}', s)).toContain("falta");
		await h.repo.setIgnored("user-leo", true, 0);
		expect(
			await runTool(h.ctx, "recordar", '{"persona": "leo", "nota": "le gusta go"}', s),
		).toContain("pidió");
		await h.repo.setIgnored("user-leo", false, 0);
		expect(await runTool(h.ctx, "nota_personal", '{"nota": "me gusta rust"}', s)).toContain(
			"guardado",
		);
		expect(await runTool(h.ctx, "nota_personal", '{"nota": "me gusta Rust!"}', s)).toContain(
			"guardado",
		);
		expect((await h.repo.notesOfKind("self")).length).toBe(1);
		expect(await runTool(h.ctx, "nota_personal", '{"nota": ""}', s)).toContain("vacía");
		expect(await runTool(h.ctx, "nota_personal", '{"nota": "ana preguntó algo"}', s)).toContain(
			"No guardado",
		);
	});

	test("schedules reminders with real dates", async () => {
		const s = turnState(h, "tool", refs);
		// El modelo mandó minutos, pero el mensaje dice "mañana a las 9"
		expect(
			await runTool(h.ctx, "recordatorio", '{"minutos": 30, "texto": "lo del examen"}', s),
		).toContain("programado");
		expect(
			await runTool(
				h.ctx,
				"recordatorio",
				'{"dia": "viernes", "hora": "18:00", "texto": "deploy", "persona": "leo"}',
				s,
			),
		).toContain("programado");
		expect(await runTool(h.ctx, "recordatorio", '{"dia": "nunca", "texto": "x"}', s)).toContain(
			"no entendí",
		);
		expect(await runTool(h.ctx, "recordatorio", '{"texto": "sin fecha"}', s)).toContain(
			"entre 1 minuto",
		);
		const due = await h.repo.takeDueReminders(Number.MAX_SAFE_INTEGER);
		expect(due.map((r) => r.userName).sort()).toEqual(["ana", "leo"]);
		expect(due.find((r) => r.userName === "ana")?.dueAt).toBe(
			Date.parse("2026-03-11T14:00:00.000Z"),
		);
		expect(
			await runTool(
				h.ctx,
				"recordatorio",
				'{"minutos": 5, "texto": "x"}',
				turnState(h, "tool", new Map()),
			),
		).toContain("a quién");
	});

	test("validates files, threads and polls", async () => {
		const s = turnState(h, "tool", refs);
		expect(await runTool(h.ctx, "enviar_archivo", '{"nombre": "", "contenido": ""}', s)).toContain(
			"falta",
		);
		expect(await runTool(h.ctx, "crear_hilo", '{"titulo": "", "texto": ""}', s)).toContain("falta");
		expect(
			await runTool(h.ctx, "crear_encuesta", '{"pregunta": "x", "opciones": ["a"]}', s),
		).toContain("2 opciones");
		const dm = { ...s, isDM: true };
		expect(await runTool(h.ctx, "crear_hilo", '{"titulo": "x", "texto": "y"}', dm)).toContain("DM");
		const bare = {
			...s,
			port: {
				send: h.port.send.bind(h.port),
				react: h.port.react.bind(h.port),
				typing: h.port.typing.bind(h.port),
				canReadAll: true,
			},
		};
		expect(
			await runTool(h.ctx, "enviar_archivo", '{"nombre": "a", "contenido": "b"}', bare),
		).toContain("no se pueden");
		expect(await runTool(h.ctx, "crear_hilo", '{"titulo": "a", "texto": "b"}', bare)).toContain(
			"no se pueden",
		);
		expect(
			await runTool(h.ctx, "crear_encuesta", '{"pregunta": "a", "opciones": ["b", "c"]}', bare),
		).toContain("no se pueden");
		expect(await runTool(h.ctx, "info_server", "{}", bare)).toBe("No disponible aquí");
	});

	test("the agent stays quiet when the model never acts", async () => {
		h.model.agent.push({ content: "paso" });
		const result = await runAgent(h.ctx, {
			port: h.port,
			channelId: "tool",
			channelName: "chat",
			isDM: false,
			situation: "nada",
		});
		expect(result.action).toBe("silence");
	});

	test("the agent sees images and files of the conversation", async () => {
		const rows = await h.repo.recentMessages("tool", 10);
		const last = rows.at(-1);
		if (!last) throw new Error("sin mensajes");
		h.model.agent.push(callTool("enviar_mensaje", { texto: "ya vi la captura" }));
		await runAgent(h.ctx, {
			port: h.port,
			channelId: "tool",
			channelName: "chat",
			isDM: false,
			situation: "mira",
			images: new Map([[last.id, ["data:image/png;base64,AA"]]]),
			files: new Map([[last.id, [{ name: "main.py", text: "print(1)" }]]]),
		});
		const body = h.model.bodies.at(-1);
		expect(body?.["provider"]).toMatchObject({ order: ["wafer"] });
		expect(h.model.lastPrompt()).toContain("archivo nombre=");
	});
});

describe("pingou speaks up on its own and learns", () => {
	let h: PingouHarness;
	beforeAll(async () => {
		h = await createPingouHarness();
		h.service.start(h.port);
	});
	afterAll(async () => h.close());

	async function chat(channelId: string) {
		await h.service.handleMessage(
			incoming(h, { channelId, content: "alguien sabe por qué falla el build?" }),
		);
		await h.service.handleMessage(
			incoming(h, {
				channelId,
				authorId: "user-leo",
				authorName: "leo",
				content: "ni idea, a mí también me pasa",
			}),
		);
	}

	test("waits for silence, scores the chat and speaks", async () => {
		await chat("s-1");
		h.model.json.push({
			puntaje: 9,
			tema: "build roto",
			aporte: "falta instalar las dependencias",
			emoji: "🔥",
		});
		h.model.agent.push(callTool("enviar_mensaje", { texto: "corran npm ci primero" }));
		const from = h.port.events.length;
		h.clock.advance(CONFIG.AI.TIMING.SILENCE_MS);
		await h.service.idle();
		expect(h.port.sent.at(-1)?.text).toBe("corran npm ci primero");
		// Nadie lo llamó: no "escribe" mientras decide, solo justo antes de hablar
		expect(h.port.events.slice(from)).toEqual(["typing", "send:corran npm ci primero"]);
		expect(
			await h.repo.lastInterventionAt("s-1", { trigger: "espontaneo", action: "message" }),
		).toBeGreaterThan(0);
	});

	test("does not keep personal news it only overheard", async () => {
		await seed(h, { channelId: "s-news", authorId: "user-leo", authorName: "leo", content: "ey" });
		await seed(h, { channelId: "s-news", content: "me contrataron, alguien sabe de contratos?" });
		h.model.json.push({ puntaje: 9, tema: "trabajo", emoji: "🎉", aporte: "revisar el contrato" });
		h.model.agent.push(callTool("enviar_mensaje", { texto: "que te lo den por escrito" }));
		await h.service.evaluate(h.port, "s-news", "general");
		expect(h.port.sent.at(-1)?.text).toBe("que te lo den por escrito");
		expect(await h.repo.userNotes("user-ana", false)).toHaveLength(0);
	});

	test("only reacts while it is still in cooldown", async () => {
		// Pasó el rato mínimo entre preguntas al modelo, pero sigue en cooldown para hablar
		h.clock.advance(7 * MIN);
		await h.service.handleMessage(incoming(h, { channelId: "s-1", content: "JAJAJA me salvaste" }));
		await h.service.handleMessage(
			incoming(h, { channelId: "s-1", authorId: "user-leo", authorName: "leo", content: "xd" }),
		);
		h.model.json.push({ puntaje: 9, tema: "risa", emoji: "KEKW" });
		h.clock.advance(4 * MIN);
		await h.service.idle();
		expect(h.port.reactions.at(-1)?.emoji).toBe(":KEKW:");
	});

	test("does not ask the model when there is nothing worth it", async () => {
		const before = h.model.bodies.length;
		await h.service.handleMessage(incoming(h, { channelId: "s-chat", content: "buenas" }));
		await h.service.handleMessage(
			incoming(h, {
				channelId: "s-chat",
				authorId: "user-leo",
				authorName: "leo",
				content: "todo bien",
			}),
		);
		h.clock.advance(CONFIG.AI.TIMING.SILENCE_MS);
		await h.service.idle();
		expect(h.model.bodies.length).toBe(before);
	});

	test("does not speak when blocked", async () => {
		const before = h.model.bodies.length;
		await h.service.evaluate(h.port, "s-empty", "vacío");
		await h.service.handleMessage(incoming(h, { channelId: "s-alone", content: "hola?" }));
		await h.service.evaluate(h.port, "s-alone", "solo");
		await chat("s-muted");
		await h.service.mute("s-muted", 30);
		await h.service.evaluate(h.port, "s-muted", "callado");
		await chat("s-excluded");
		await h.service.exclude("s-excluded", true);
		await h.service.evaluate(h.port, "s-excluded", "excluido");
		await chat("s-ignored");
		await h.service.ignoreUser("user-leo", true);
		await h.service.evaluate(h.port, "s-ignored", "ignorado");
		await h.service.ignoreUser("user-leo", false);
		expect(h.model.bodies.length).toBe(before);
	});

	test("low scores and failed scores keep it quiet", async () => {
		await chat("s-low");
		h.model.json.push({ puntaje: 9, tema: "x", aporte: "", emoji: "🔥" });
		const before = h.port.sent.length;
		await h.service.evaluate(h.port, "s-low", "bajo");
		await chat("s-low");
		await h.service.evaluate(h.port, "s-low", "bajo");
		expect(h.port.sent.length).toBe(before);
	});

	test("measures how it went and adapts the channel", async () => {
		const at = h.clock.now().getTime();
		for (let i = 0; i < 3; i++) {
			await h.repo.recordIntervention({
				channelId: "s-learn",
				createdAt: at - 30 * MIN + i,
				trigger: "espontaneo",
				action: "message",
				style: "corto",
				botMessageIds: [],
				snippet: "ana: hola",
			});
		}
		await h.repo.createChannel("s-learn", "aprendizaje", {
			level: "bajo",
			threshold: 8,
			cooldownMin: 40,
			maxPerHour: 1,
			excluded: false,
		});
		// La de s-1 tuvo respuesta y reacciones
		const botMessage = h.port.sent.find((s) => s.text === "corran npm ci primero");
		await h.service.handleMessage(
			incoming(h, {
				channelId: "s-1",
				replyToId: botMessage?.id,
				content: "jaja buenísimo, gracias",
				mentionsBot: false,
			}),
		);
		await h.service.handleReaction({
			messageId: botMessage?.id ?? "",
			channelId: "s-1",
			userId: "user-leo",
			emoji: "😂",
		});
		await h.service.handleReaction({
			messageId: botMessage?.id ?? "",
			channelId: "s-1",
			userId: "user-x",
			emoji: "👎",
		});
		await h.service.removeReaction({
			messageId: botMessage?.id ?? "",
			channelId: "s-1",
			userId: "user-x",
			emoji: "👎",
		});
		h.clock.advance(11 * MIN);
		await h.service.sweep();
		const channel = await h.repo.findChannel("s-learn");
		expect(channel?.threshold).toBe(8.5);
		expect(channel?.cooldownMin).toBe(56);
		const summary = await h.repo.measuredSummary("s-1");
		expect(summary.n).toBeGreaterThan(0);
		const status = await h.service.status("s-learn");
		expect(status).toContain("umbral 8 → 8.5");
	});

	test("reflects on the measured interventions", async () => {
		h.model.json.push({
			lecciones: [
				{ ambito: "canal", donde: "aprendizaje", texto: "aquí casi no hables" },
				{ ambito: "persona", donde: "leo", texto: "a leo le gustan los datos" },
				{ ambito: "global", texto: "sé breve" },
				{ ambito: "canal", donde: "no-existe", texto: "otra" },
			],
			nota_personal: "me cuesta callarme",
		});
		const text = await h.service.reflect();
		expect(text).toContain("4 lecciones");
		const lessons = await h.repo.activeLessons();
		expect(lessons.map((l) => l.scope).sort()).toEqual(["channel", "global", "global", "user"]);
		expect(await h.service.status("s-learn")).toContain("aquí casi no hables");
		h.model.json.push(null);
		expect(await h.service.reflect()).toContain("No pude reflexionar");
	});
});

describe("pingou background tasks and commands", () => {
	let h: PingouHarness;
	beforeAll(async () => {
		h = await createPingouHarness({ settings: { awayBreaks: true } });
		h.service.start(h.port);
	});
	afterAll(async () => h.close());

	test("fires due reminders with a ping", async () => {
		await h.repo.addReminder({
			channelId: "b-1",
			channelName: "general",
			userId: "user-ana",
			userName: "ana",
			text: "lo del examen",
			dueAt: h.clock.now().getTime() - 1,
			createdAt: 0,
		});
		await h.service.sweep();
		expect(h.port.sent.at(-1)).toMatchObject({
			text: "te recuerdo: lo del examen",
			ping: "user-ana",
		});
	});

	test("answers forum posts nobody answered", async () => {
		const thread = { kind: "forum" as const, parentName: "ayuda", ownerId: "user-ana" };
		const post = incoming(h, { channelId: "f-1", content: "cómo centro un div", thread });
		await h.service.handleMessage(post);
		await h.service.checkForums(h.port);
		expect((await h.repo.findChannel("f-1"))?.forumChecked).toBe(false);
		h.clock.advance(16 * MIN);
		h.model.agent.push(callTool("enviar_mensaje", { texto: "usa flexbox" }));
		await h.service.checkForums(h.port);
		expect(h.port.sent.at(-1)?.text).toBe("usa flexbox");
		expect((await h.repo.findChannel("f-1"))?.forumChecked).toBe(true);
	});

	test("summarizes long channels", async () => {
		for (let i = 0; i < 85; i++) await seed(h, { channelId: "sum", content: `mensaje ${i}` });
		h.model.json.push({ resumen: "hablaron de cosas" });
		await maybeSummarize(h.ctx, "sum");
		expect((await h.repo.findChannel("sum"))?.summary).toBe("hablaron de cosas");
	});

	test("loads history once and forgets deleted messages", async () => {
		const old = incoming(h, {
			channelId: "hist",
			content: "mensaje viejo con clave sk-proj-abcdefghijklmnopqrstuvwxyz123456",
		});
		const own = incoming(h, {
			channelId: "hist",
			authorId: "bot",
			authorName: "Pingou",
			content: "respuesta mía",
		});
		await h.service.loadHistory("hist", async () => [old, own]);
		await h.service.loadHistory("hist", async () => {
			throw new Error("no debería pedirlo de nuevo");
		});
		const rows = await h.repo.recentMessages("hist", 10);
		expect(rows.map((r) => r.isBot)).toEqual([false, true]);
		expect(rows[0]?.content).toContain("[CLAVE REDACTADA]");
		await h.service.forgetMessage(old.id);
		expect(await h.repo.getMessage(old.id)).toBeNull();
	});

	test("deletes what is older than the retention", async () => {
		await seed(h, { channelId: "ret", content: "viejo", createdAt: 0 });
		await h.repo.createChannel("ret", "ret", {
			level: "medio",
			threshold: 8,
			cooldownMin: 20,
			maxPerHour: 2,
			excluded: false,
		});
		await h.repo.updateChannel("ret", { summary: "hablaron de algo viejo" });
		await h.repo.addReminder({
			channelId: "ret",
			channelName: "ret",
			userId: "user-ana",
			userName: "ana",
			text: "recordatorio viejo",
			dueAt: 1,
			createdAt: 0,
		});
		await h.repo.takeDueReminders(2);
		expect(await h.service.applyRetention()).toBeGreaterThan(0);
		const left = await h.database.query<{ n: number }>(
			"select count(*)::int as n from pingou_reminders where channel_id = 'ret'",
		);
		expect(left[0]?.n).toBe(0);
		expect(await h.repo.recentMessages("ret", 5)).toHaveLength(0);
		expect((await h.repo.findChannel("ret"))?.summary).toBe("");
		// Un canal con mensajes recientes conserva su resumen
		expect((await h.repo.findChannel("sum"))?.summary).toBe("hablaron de cosas");
	});

	test("commands change the channel settings", async () => {
		expect(await h.service.setLevel("cmd", "alto")).toContain("Nivel alto");
		expect((await h.repo.findChannel("cmd"))?.threshold).toBe(6);
		expect(await h.service.describe("cmd", "ayuda técnica")).toContain("ayuda técnica");
		expect(await h.service.exclude("cmd", true)).toContain("No me meto");
		expect(await h.service.exclude("cmd", false)).toContain("Vuelvo");
		expect(await h.service.mute("cmd", 10)).toBe("ok, me callo 10 min");
		expect(await h.service.addFact("el server cumple 5 años en mayo")).toContain("guardado");
		const status = await h.service.status("cmd");
		expect(status).toContain("nivel alto");
		expect(status).toContain("callado hasta");
		expect(status).toContain("Ratos de ausente");
		expect(await h.service.ignoreUser("user-ana", true)).toContain("no me meto");
		expect(await h.service.ignoreUser("user-ana", false)).toContain("vuelvo");
	});

	test("forget clears what it learned", async () => {
		await h.repo.insertNote({
			kind: "user",
			ownerId: "user-zoe",
			ownerName: "zoe",
			text: "usa vim",
			private: false,
			createdAt: 0,
		});
		await seed(h, { channelId: "zoe", authorId: "user-zoe", authorName: "zoe", content: "hola" });
		expect(await h.service.forget("yo", "cmd", "user-zoe")).toContain("borré 1 nota(s)");
		expect(await h.repo.recentMessages("zoe", 5)).toEqual([]);
		expect(await h.service.forget("yo", "cmd", "user-zoe")).toContain("No tenía nada");
		expect(await h.service.forget("canal", "cmd", "x")).toContain("este canal");
		expect((await h.repo.findChannel("cmd"))?.threshold).toBe(8);
		expect(await h.service.forget("todo", "cmd", "x")).toContain("Olvidé todo");
		expect(await h.repo.activeLessons()).toHaveLength(0);
	});
});

describe("voice messages", () => {
	test("are only transcribed when they are for the bot or it is in the chat", async () => {
		const h = await createPingouHarness();
		const voice = { authorId: "user-ana", isDM: false, mentionsBot: false, content: "" };
		expect(await h.service.mayTranscribe("audios", voice)).toBe(false);
		expect(await h.service.mayTranscribe("audios", { ...voice, isDM: true })).toBe(true);
		expect(await h.service.mayTranscribe("audios", { ...voice, mentionsBot: true })).toBe(true);
		await h.repo.saveMessage({
			id: "bot-audio",
			channelId: "audios",
			channelName: "audios",
			authorId: "bot",
			authorName: "Pingou",
			isBot: true,
			content: "cuéntame",
			replyTo: null,
			mentionsBot: false,
			isDm: false,
			createdAt: h.clock.now().getTime(),
		});
		expect(await h.service.mayTranscribe("otro", { ...voice, replyToId: "bot-audio" })).toBe(true);
		expect(await h.service.mayTranscribe("audios", voice)).toBe(true);
		h.clock.advance(31 * MIN);
		expect(await h.service.mayTranscribe("audios", voice)).toBe(false);
		await h.close();
	});
});

describe("people who used /pingou ignorarme", () => {
	let h: PingouHarness;
	const leo = { authorId: "user-leo", authorName: "leo" };
	beforeAll(async () => {
		h = await createPingouHarness();
		h.service.start(h.port);
	});
	afterAll(async () => h.close());

	const everythingFrom = (userId: string) =>
		h.database.query(
			"select id from pingou_messages where author_id = $1 union all select message_id from pingou_reactions where user_id = $1",
			[userId],
		);

	test("deletes what was stored, also summaries that may quote them", async () => {
		await h.service.handleMessage(incoming(h, { ...leo, channelId: "ig", content: "uso arch" }));
		await h.service.handleMessage(incoming(h, { channelId: "ig", content: "yo debian" }));
		await h.repo.updateChannel("ig", { summary: "leo usa arch" });
		await h.repo.recordIntervention({
			channelId: "ig",
			createdAt: 0,
			trigger: "mencion",
			action: "message",
			snippet: "leo: uso arch",
		});
		await h.service.handleReaction({
			messageId: "x",
			channelId: "ig",
			userId: "user-leo",
			emoji: "🔥",
		});
		const about = { scope: "user", targetName: "leo", text: "le gusta linux" };
		await h.repo.replaceLessons([{ ...about, targetId: "user-leo" }], 0);
		expect(await everythingFrom("user-leo")).toHaveLength(2);

		await h.service.ignoreUser("user-leo", true);
		expect(await everythingFrom("user-leo")).toEqual([]);
		expect((await h.repo.recentMessages("ig", 5)).map((m) => m.content)).toEqual(["yo debian"]);
		expect((await h.repo.findChannel("ig"))?.summary).toBe("");
		const [intervention] = await h.database.query<{ snippet: string | null }>(
			"select snippet from pingou_interventions where channel_id = 'ig'",
		);
		expect(intervention?.snippet).toBeNull();
		expect(await h.repo.activeLessons()).toEqual([]);
	});

	test("stores nothing they write to others, from any entry point", async () => {
		const calls = h.model.bodies.length;
		const chat = incoming(h, { ...leo, channelId: "ig", content: "alguien juega hoy?" });
		await h.service.handleMessage(chat);
		await h.service.handleReaction({
			messageId: "y",
			channelId: "ig",
			userId: "user-leo",
			emoji: "👍",
		});
		await h.service.loadHistory("ig-old", async () => [
			incoming(h, { ...leo, channelId: "ig-old", content: "mensaje viejo" }),
			incoming(h, { channelId: "ig-old", content: "de ana" }),
		]);
		await h.service.answerNewPost(incoming(h, { ...leo, channelId: "ig-post" }), "ayuda");
		expect(await everythingFrom("user-leo")).toEqual([]);
		expect(await h.repo.recentMessages("ig-old", 5)).toHaveLength(1);
		expect(h.model.bodies.length).toBe(calls);
	});

	test("does not join a chat where they just wrote", async () => {
		await seed(h, { channelId: "ig", content: "¿alguien sabe por qué falla docker compose?" });
		const calls = h.model.bodies.length;
		await h.service.evaluate(h.port, "ig", "ig");
		expect(h.model.bodies.length).toBe(calls);
	});

	test("their answer in a forum post still counts as an answer", async () => {
		await h.repo.createChannel("ig-forum", "post", {
			level: "medio",
			threshold: 8,
			cooldownMin: 20,
			maxPerHour: 2,
			excluded: false,
		});
		await h.repo.updateChannel("ig-forum", { kind: "forum", ownerId: "user-ana" });
		await h.service.handleMessage(
			incoming(h, { ...leo, channelId: "ig-forum", content: "prueba esto" }),
		);
		expect((await h.repo.findChannel("ig-forum"))?.forumChecked).toBe(true);
		expect(await everythingFrom("user-leo")).toEqual([]);
	});

	test("naming the bot without talking to it leaves nothing behind", async () => {
		h.model.json.push({ para: "habla_de_el" });
		await h.service.handleMessage(
			incoming(h, { ...leo, channelId: "ig", content: "ayer pingou dijo algo raro" }),
		);
		expect(await everythingFrom("user-leo")).toEqual([]);
	});

	test("still answers when they talk to it and keeps only that", async () => {
		h.model.agent.push(callTool("enviar_mensaje", { texto: "todo bien" }));
		const m = incoming(h, {
			...leo,
			channelId: "ig",
			mentionsBot: true,
			content: "@Pingou qué tal",
		});
		await h.service.handleMessage(m);
		expect(h.port.sent.at(-1)?.text).toBe("todo bien");
		expect(await everythingFrom("user-leo")).toEqual([{ id: m.id }]);
		const botId = h.port.sent.at(-1)?.id ?? "";
		expect(
			await h.service.mayRead({ ...m, mentionsBot: false, content: "gracias", replyToId: botId }),
		).toBe(true);
		expect(await h.service.mayRead({ ...m, mentionsBot: false, content: "gracias" })).toBe(false);
	});
});
