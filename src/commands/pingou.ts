import {
	Command,
	type CommandContext,
	createBooleanOption,
	createIntegerOption,
	createStringOption,
	Declare,
	Options,
	SubCommand,
} from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { isLevel } from "@/services/pingou/settings";

const STAFF = [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR];

function isStaff(ctx: CommandContext): boolean {
	const roles = ctx.member?.roles.keys ?? [];
	return STAFF.some((role) => roles.includes(role));
}

/** Respuesta solo para quien usó el comando, sin pings. */
function reply(ctx: CommandContext, content: string) {
	return ctx.write({
		content: content.slice(0, 1990),
		flags: MessageFlags.Ephemeral,
		allowed_mentions: { parse: [] },
	});
}

const AI_OFF = "La IA de Pingou no está configurada en este bot.";

async function staffOnly(ctx: CommandContext): Promise<boolean> {
	if (isStaff(ctx)) return true;
	await reply(ctx, "Eso solo lo pueden hacer los admins y mods.");
	return false;
}

@Declare({ name: "aprendido", description: "Qué aprendió Pingou en este canal" })
export class LearnedCommand extends SubCommand {
	override async run(ctx: CommandContext) {
		const { pingou } = getRuntime();
		if (!pingou.enabled) return reply(ctx, AI_OFF);
		return reply(ctx, await pingou.status(ctx.channelId));
	}
}

const muteOptions = {
	minutos: createIntegerOption({
		description: "Por defecto 60",
		min_value: 1,
		max_value: 720,
	}),
};

@Declare({ name: "callate", description: "Que no se meta solo en este canal por un rato" })
@Options(muteOptions)
export class MuteCommand extends SubCommand {
	override async run(ctx: CommandContext<typeof muteOptions>) {
		const { pingou } = getRuntime();
		if (!pingou.enabled) return reply(ctx, AI_OFF);
		const max = isStaff(ctx) ? 720 : 120;
		return reply(ctx, await pingou.mute(ctx.channelId, Math.min(ctx.options.minutos ?? 60, max)));
	}
}

const levelOptions = {
	valor: createStringOption({
		description: "Cuánto se mete",
		required: true,
		choices: [
			{ name: "bajo", value: "bajo" },
			{ name: "medio", value: "medio" },
			{ name: "alto", value: "alto" },
		] as const,
	}),
};

@Declare({
	name: "nivel",
	description: "Cuánto se mete sin que lo llamen en este canal (luego lo ajusta solo)",
})
@Options(levelOptions)
export class LevelCommand extends SubCommand {
	override async run(ctx: CommandContext<typeof levelOptions>) {
		const { pingou } = getRuntime();
		if (!pingou.enabled) return reply(ctx, AI_OFF);
		if (!(await staffOnly(ctx))) return;
		const level = ctx.options.valor;
		if (!isLevel(level)) return reply(ctx, "Ese nivel no existe.");
		return reply(ctx, await pingou.setLevel(ctx.channelId, level));
	}
}

const describeOptions = {
	descripcion: createStringOption({
		description: "Por ejemplo: ayuda técnica, respuestas concretas",
		required: true,
		max_length: 300,
	}),
};

@Declare({ name: "canal", description: "Describe para qué es este canal" })
@Options(describeOptions)
export class DescribeCommand extends SubCommand {
	override async run(ctx: CommandContext<typeof describeOptions>) {
		const { pingou } = getRuntime();
		if (!pingou.enabled) return reply(ctx, AI_OFF);
		if (!(await staffOnly(ctx))) return;
		return reply(ctx, await pingou.describe(ctx.channelId, ctx.options.descripcion));
	}
}

const excludeOptions = {
	activo: createBooleanOption({ description: "true para excluir", required: true }),
};

@Declare({ name: "excluir", description: "Que nunca se meta solo en este canal" })
@Options(excludeOptions)
export class ExcludeCommand extends SubCommand {
	override async run(ctx: CommandContext<typeof excludeOptions>) {
		const { pingou } = getRuntime();
		if (!pingou.enabled) return reply(ctx, AI_OFF);
		if (!(await staffOnly(ctx))) return;
		return reply(ctx, await pingou.exclude(ctx.channelId, ctx.options.activo));
	}
}

const factOptions = {
	texto: createStringOption({ description: "El dato", required: true, max_length: 300 }),
};

@Declare({
	name: "dato",
	description: "Guarda un dato fijo del server que Pingou tiene siempre en cuenta",
})
@Options(factOptions)
export class FactCommand extends SubCommand {
	override async run(ctx: CommandContext<typeof factOptions>) {
		const { pingou } = getRuntime();
		if (!pingou.enabled) return reply(ctx, AI_OFF);
		if (!(await staffOnly(ctx))) return;
		return reply(ctx, await pingou.addFact(ctx.options.texto));
	}
}

const forgetOptions = {
	que: createStringOption({
		description: "Qué borrar",
		required: true,
		choices: [
			{ name: "lo que sabe de mí", value: "yo" },
			{ name: "lo aprendido en este canal", value: "canal" },
			{ name: "todo lo aprendido", value: "todo" },
		] as const,
	}),
};

@Declare({ name: "olvidar", description: "Borra lo que Pingou recuerda de ti o lo que aprendió" })
@Options(forgetOptions)
export class ForgetCommand extends SubCommand {
	override async run(ctx: CommandContext<typeof forgetOptions>) {
		const { pingou } = getRuntime();
		const scope = ctx.options.que;
		if (scope !== "yo" && !(await staffOnly(ctx))) return;
		return reply(ctx, await pingou.forget(scope, ctx.channelId, ctx.author.id));
	}
}

@Declare({ name: "reflexionar", description: "Que revise ahora cómo le fue y saque lecciones" })
export class ReflectCommand extends SubCommand {
	override async run(ctx: CommandContext) {
		const { pingou } = getRuntime();
		if (!pingou.enabled) return reply(ctx, AI_OFF);
		if (!(await staffOnly(ctx))) return;
		await ctx.deferReply(true);
		const text = await pingou.reflect();
		return ctx.editOrReply({ content: text.slice(0, 1990), allowed_mentions: { parse: [] } });
	}
}

const ignoreOptions = {
	activo: createBooleanOption({ description: "false para volver a la normalidad", required: true }),
};

@Declare({
	name: "ignorarme",
	description: "Que Pingou no se meta en tus charlas ni guarde nada sobre ti",
})
@Options(ignoreOptions)
export class IgnoreCommand extends SubCommand {
	override async run(ctx: CommandContext<typeof ignoreOptions>) {
		const { pingou } = getRuntime();
		return reply(ctx, await pingou.ignoreUser(ctx.author.id, ctx.options.activo));
	}
}

@Declare({ name: "pingou", description: "Controla la IA de Pingou" })
@Options([
	LearnedCommand,
	MuteCommand,
	LevelCommand,
	DescribeCommand,
	ExcludeCommand,
	FactCommand,
	ForgetCommand,
	ReflectCommand,
	IgnoreCommand,
])
export default class PingouCommand extends Command {}
