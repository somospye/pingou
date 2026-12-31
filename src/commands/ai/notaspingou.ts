import {
	Command,
	type CommandContext,
	createIntegerOption,
	createStringOption,
	Declare,
	Middlewares,
	Options,
} from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import type { NoteRow } from "@/repositories/pingouRepository";
import { pingouService } from "@/services/pingou";
import { Embeds } from "@/utils/embeds";

const options = {
	agregar: createStringOption({
		description: "Un dato del server que la IA debe tener siempre en cuenta",
		max_length: 300,
	}),
	borrar: createIntegerOption({
		description: "Número de la nota que quieres borrar",
	}),
};

function list(title: string, notes: NoteRow[]): string {
	const lines = notes.map(
		(note) => `\`${note.id}\` ${note.text} (por <@${note.userId}>)`,
	);
	return `**${title}**\n${lines.join("\n") || "Ninguna."}`;
}

/**
 * Lo que la IA tiene en cuenta en todas sus respuestas: los datos que pone el
 * staff y las notas que ella misma guarda. Sirve para revisar y borrar lo que
 * alguien le haya hecho anotar.
 */
@Declare({
	name: "notaspingou",
	description: "Ve, agrega o borra las notas que la IA de Pingou usa siempre",
	props: {
		requiredRoles: [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR],
	},
})
@Options(options)
@Middlewares(["auth"])
export default class NotasPingouCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const { agregar, borrar } = ctx.options;
		await ctx.deferReply(true);

		if (agregar) {
			await pingouService.addServerFact(agregar, {
				id: ctx.author.id,
				name: ctx.author.username,
			});
		}
		if (borrar !== undefined && !(await pingouService.deleteNote(borrar))) {
			return ctx.editOrReply({
				embeds: [
					Embeds.errorEmbed(
						"No existe",
						`No hay una nota con el \`${borrar}\`.`,
					),
				],
				flags: MessageFlags.Ephemeral,
			});
		}

		const { server, self } = await pingouService.sharedNotes();
		return ctx.editOrReply({
			embeds: [
				Embeds.successEmbed(
					"Notas de la IA",
					[
						list("Datos del server (staff)", server),
						list("Lo que anotó Pingou", self),
					]
						.join("\n\n")
						.slice(0, 4000),
				),
			],
			flags: MessageFlags.Ephemeral,
		});
	}
}
