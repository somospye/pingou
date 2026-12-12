import { createEvent, type Message } from "seyfert";
import { handleSecretGuard } from "../messageCreate/secretGuard";

export default createEvent({
	data: { once: false, name: "messageUpdate" },
	async run([message]) {
		if (message.author?.bot) return;
		// Editar un mensaje para agregarle una clave también cuenta
		await handleSecretGuard(message as Message);
	},
});
