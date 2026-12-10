import { createEvent, type Message } from "seyfert";
import { handleScamGuard } from "../messageCreate/scamGuard";
import { handleSecretGuard } from "../messageCreate/secretGuard";

export default createEvent({
	data: { once: false, name: "messageUpdate" },
	async run([message], client) {
		if (message.author?.bot) return;
		// Editar un mensaje para agregarle una clave también cuenta
		if (await handleSecretGuard(message as Message)) return;
		await handleScamGuard(message as Message, client);
	},
});
