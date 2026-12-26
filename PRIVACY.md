# Política de privacidad de Pingou

*Vigente desde el 25 de diciembre de 2026. [English version below](#pingou-privacy-policy).*

Pingou es el bot del servidor de Discord **Programadores y Estudiantes (PyE)**. Lo mantiene el staff de PyE y su código es público en <https://github.com/somospye/pingou>. Esta política explica qué datos usa, para qué, cuánto tiempo los guarda y con quién los comparte.

## Qué datos usa y para qué

**Funciones de comunidad** (reputación, moderación, invitaciones, empleos, sugerencias, starboard, anti-estafas y anti-spam):

- IDs de usuario, de canal y de mensaje, puntos de reputación y quién los dio, y casos de moderación (sanción, motivo y moderador).
- Invitaciones: al entrar alguien, con qué invitación entró, de quién es y la hora. También las ofertas de empleo y sugerencias que la gente envía.
- Para detectar spam repetido no se guarda el texto: solo huellas (hashes) de las publicaciones, durante 7 días.
- Los mensajes con claves expuestas se borran y no se guardan. El staff solo ve qué tipo de clave era, nunca la clave.
- Para detectar estafas, el bot revisa los links de cada mensaje contra una lista pública de dominios maliciosos y abre los links acortados para ver a dónde llevan. Si un mensaje parece una estafa, se lo muestra al staff en un canal privado.

**Asistente con IA:**

- **Mensajes de los canales donde está el bot:** texto, nombre visible, ID del autor, canal, a qué mensaje responde y hora. Los usa para entender la charla, saber si le hablan a él o si puede ayudar, y responder con contexto.
- **Reacciones a los mensajes**, para saber cómo cayó lo que dijo y ajustar cuándo intervenir. De ahí saca lecciones cortas para sí mismo, por ejemplo que a alguien no le gusta que se meta en sus charlas.
- **Notas sobre personas** que el bot guarda cuando alguien **le cuenta a él** algo de sí mismo (por ejemplo, qué estudia). No anota lo que la gente habla entre sí. Como mucho 8 por persona. Lo que alguien cuenta por DM solo se usa en su propio DM.
- **Imágenes y archivos adjuntos:** se leen para responder y se descartan. Nunca se guardan en la base de datos.
- **Recordatorios que alguien pide**, hasta que se avisan.

Antes de guardar o procesar cualquier texto, el bot reemplaza las claves y contraseñas que detecta por `[CLAVE REDACTADA]`. Los registros técnicos (logs) nunca incluyen el texto de los mensajes.

## Cuánto tiempo se guardan

- Los mensajes, las reacciones, los recordatorios ya avisados y los fragmentos de charla que usa para aprender **se borran a los 30 días**.
- Cada canal tiene un resumen corto de la charla, que se rehace con los mensajes nuevos y se borra cuando ya no queda ningún mensaje guardado de ese canal.
- Si borras un mensaje en Discord, también se borra lo que el bot guardó de él.
- Las notas sobre una persona se conservan hasta que esa persona las borra (ver más abajo).
- Los datos de las funciones de comunidad se conservan mientras sean necesarios para esas funciones. Por ejemplo, el historial de moderación se guarda mientras sirva para la moderación del servidor.

## Con quién se comparten

No vendemos ni compartimos datos con anunciantes o brokers de datos. Para funcionar, el asistente envía a estos servicios solo lo necesario:

- **OpenRouter**, y a través de él el proveedor del modelo (Wafer o, si falla, Cohere, BaseTen o DeepInfra). Reciben la conversación reciente y los adjuntos para generar la respuesta. Usamos solo proveedores con **retención cero**, y no se permite que los datos se guarden ni se usen para entrenar modelos.
- **Bing o Tavily** (búsquedas web): solo la consulta que escribe el bot.
- **Jina Reader** (lectura de páginas): solo el link que el bot va a leer.
- **API de GitHub**: solo la dirección del repo, archivo o issue.
- **Wandbox**: solo el fragmento de código que el bot decide ejecutar.
- Opcionales, si están activados: **Groq** (transcripción de mensajes de voz, solo los que van para el bot o se envían en una charla en la que está participando) y **Tenor** (GIFs).

**Ningún mensaje del servidor se usa para entrenar modelos de inteligencia artificial.**

## Tus opciones

- `/pingou olvidar` → "lo que sabe de mí": borra al momento tus mensajes guardados, tus reacciones, y las notas y lecciones sobre ti.
- `/pingou ignorarme`: la IA borra todo lo anterior y deja de guardar lo que escribes y de enviarlo a otros servicios. Si le hablas tú (lo nombras, le respondes o le escribes por DM), te contesta y guarda solo eso, hasta 30 días. La moderación automática (estafas, claves expuestas y spam) sigue revisando los mensajes de todos, porque protege al resto del servidor.
- Si borras un mensaje, el bot también lo olvida.
- Para cualquier otra solicitud (ver, corregir o borrar tus datos de las funciones de comunidad) o para reportar un problema, contacta al staff de PyE en el servidor: **<https://discord.gg/programacion>**. Puedes abrir un ticket o escribirle a cualquier admin.

## Seguridad

Los datos se guardan en una base de datos PostgreSQL de acceso restringido, administrada por el staff de PyE. El texto que escribe la gente (mensajes, nombres visibles, notas, resúmenes, recordatorios, sugerencias, empleos y motivos de moderación) se guarda **cifrado con AES-256-GCM**, y la clave no está en la base de datos. Las claves de los servicios nunca se publican ni se registran.

## Cambios

Si esta política cambia, se actualiza este documento y se avisa en el servidor.

---

# Pingou Privacy Policy

*Effective December 25, 2026.*

Pingou is the bot of the **Programadores y Estudiantes (PyE)** Discord server. It is maintained by the PyE staff and its source code is public at <https://github.com/somospye/pingou>. This policy explains what data it uses, why, for how long, and who it is shared with.

## What data it uses and why

**Community features** (reputation, moderation, invites, job posts, suggestions, starboard, scam and spam protection):

- User, channel and message IDs, reputation points and who gave them, and moderation cases (action, reason and moderator).
- Invites: when someone joins, which invite they used, whose it is, and the time. Also the job posts and suggestions people submit.
- To detect repeated spam the bot does not store text: it stores only hashes of the posts, for 7 days.
- Messages with exposed secrets are deleted and not stored. Staff only see what type of secret it was, never the secret itself.
- To detect scams, the bot checks the links in each message against a public list of malicious domains and opens shortened links to see where they lead. If a message looks like a scam, it is shown to the staff in a private channel.

**AI assistant:**

- **Messages in channels where the bot is present:** text, display name, author ID, channel, the message being replied to, and time. They are used to follow the conversation, know whether someone is talking to the bot or whether it can help, and answer with context.
- **Reactions to messages**, to learn how its replies were received and adjust when it should speak. From these it writes short lessons for itself, for example that someone does not like it joining their conversations.
- **Notes about people** that the bot saves when someone **tells the bot** something about themselves (for example, what they study). It does not note down what people say to each other. At most 8 per person. What someone shares in a DM is only used in their own DM.
- **Image and file attachments:** read to answer, then discarded. They are never stored in the database.
- **Reminders people ask for**, until they are delivered.

Before storing or processing any text, the bot replaces detected keys and passwords with `[CLAVE REDACTADA]`. Technical logs never include message text.

## Retention

- Messages, reactions, delivered reminders and the conversation snippets used for learning are **deleted after 30 days**.
- Each channel has a short summary of the conversation, which is rewritten as new messages arrive and deleted once no stored messages from that channel remain.
- If you delete a message on Discord, what the bot stored from it is deleted too.
- Notes about a person are kept until that person deletes them (see below).
- Community feature data is kept as long as needed for those features. For example, moderation history is kept as long as it is useful for moderating the server.

## Who it is shared with

We do not sell or share data with advertisers or data brokers. To work, the assistant sends only what is needed to these services:

- **OpenRouter**, and through it the model provider (Wafer or, if it fails, Cohere, BaseTen or DeepInfra). They receive the recent conversation and attachments to generate the reply. We only use **zero data retention** providers, and data may not be stored or used to train models.
- **Bing or Tavily** (web search): only the query the bot writes.
- **Jina Reader** (page reading): only the link the bot reads.
- **GitHub API**: only the repository, file or issue address.
- **Wandbox**: only the code snippet the bot decides to run.
- Optional, if enabled: **Groq** (voice message transcription, only for those sent to the bot or in a conversation it is taking part in) and **Tenor** (GIFs).

**No server message is ever used to train artificial intelligence models.**

## Your choices

- `/pingou olvidar` → "lo que sabe de mí": immediately deletes your stored messages, your reactions, and the notes and lessons about you.
- `/pingou ignorarme` (opt out): the AI deletes all of the above and stops storing what you write or sending it to other services. If you talk to it yourself (by naming it, replying to it or sending it a DM), it answers and stores only that, for up to 30 days. Automated moderation (scams, exposed secrets and spam) still checks everyone's messages, because it protects the rest of the server.
- If you delete a message, the bot forgets it too.
- For any other request (accessing, correcting or deleting your community feature data) or to report a problem, contact the PyE staff on the server: **<https://discord.gg/programacion>**. You can open a ticket or message any admin.

## Security

Data is stored in a restricted-access PostgreSQL database managed by the PyE staff. The text people write (messages, display names, notes, summaries, reminders, suggestions, job posts and moderation reasons) is stored **encrypted with AES-256-GCM**, and the key is not kept in the database. Service keys are never published or logged.

## Changes

If this policy changes, this document is updated and the change is announced on the server.
