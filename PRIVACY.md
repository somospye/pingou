# Política de privacidad de Pingou

*Vigente desde el 13 de diciembre de 2026. [English version below](#pingou-privacy-policy).*

Pingou es el bot del servidor de Discord **Programadores y Estudiantes (PyE)**. Lo mantiene el staff de PyE y su código es público en <https://github.com/somospye/pingou>. Esta política explica qué datos usa, para qué, cuánto tiempo los guarda y con quién los comparte.

## Qué datos usa y para qué

**Funciones de comunidad** (reputación, moderación, invitaciones, empleos, sugerencias, starboard, anti-estafas y anti-spam):

- IDs de usuario, de canal y de mensaje, puntos de reputación y quién los dio, y casos de moderación (sanción, motivo y moderador).
- Invitaciones (quién invitó a quién) y las ofertas de empleo y sugerencias que la gente envía.
- Para detectar spam repetido no se guarda el texto: solo huellas (hashes) de las publicaciones, durante 7 días.
- Los mensajes con claves expuestas se borran y no se guardan.

**Asistente con IA:**

- **Mensajes de los canales donde está el bot:** texto, nombre visible, ID del autor, canal, a qué mensaje responde y hora. Los usa para entender la charla, decidir si le hablan a él y responder con contexto.
- **Reacciones a los mensajes**, para saber cómo cayó lo que dijo y ajustar cuándo intervenir.
- **Notas sobre personas** que el bot guarda cuando alguien cuenta algo de sí mismo (por ejemplo, qué estudia). Como mucho 8 por persona. Lo que alguien cuenta por DM solo se usa en su propio DM.
- **Imágenes y archivos adjuntos:** se leen para responder y se descartan. Nunca se guardan en la base de datos.
- **Recordatorios que alguien pide**, hasta que se avisan.

Antes de guardar o procesar cualquier texto, el bot reemplaza las claves y contraseñas que detecta por `[CLAVE REDACTADA]`. Los registros técnicos (logs) nunca incluyen el texto de los mensajes.

## Cuánto tiempo se guardan

- Los mensajes, las reacciones, los recordatorios ya avisados y los fragmentos de charla que usa para aprender **se borran a los 30 días**.
- Si borras un mensaje en Discord, también se borra lo que el bot guardó de él.
- Las notas sobre una persona se conservan hasta que esa persona las borra (ver más abajo).
- Los datos de las funciones de comunidad se conservan mientras sean necesarios para esas funciones. Por ejemplo, el historial de moderación se guarda mientras sirva para la moderación del servidor.

## Con quién se comparten

No vendemos ni compartimos datos con anunciantes o brokers de datos. Para funcionar, el asistente envía a estos servicios solo lo necesario:

- **OpenRouter**, y a través de él los proveedores del modelo (Relace para texto y Wafer para imágenes). Reciben la conversación reciente y los adjuntos para generar la respuesta. Usamos solo proveedores con **retención cero**, y no se permite que los datos se guarden ni se usen para entrenar modelos.
- **Bing o Tavily** (búsquedas web): solo la consulta que escribe el bot.
- **Jina Reader** (lectura de páginas): solo el link que el bot va a leer.
- **API de GitHub**: solo la dirección del repo, archivo o issue.
- **Wandbox**: solo el fragmento de código que el bot decide ejecutar.
- Opcionales, si están activados: **Groq** (transcripción de mensajes de voz) y **Tenor** (GIFs).

**Ningún mensaje del servidor se usa para entrenar modelos de inteligencia artificial.**

## Tus opciones

- `/pingou olvidar` → "lo que sabe de mí": borra lo que el bot recuerda de ti.
- `/pingou ignorarme`: el bot deja de intervenir en tus charlas, borra lo que recordaba de ti y no guarda notas nuevas sobre ti. Tus mensajes se siguen leyendo con la retención normal de 30 días, y si le hablas directamente te responde igual.
- Si borras un mensaje, el bot también lo olvida.
- Para cualquier otra solicitud (ver o borrar tus datos de las funciones de comunidad), abre un ticket con el staff de PyE en el servidor o escribe a **[correo de contacto]**.

## Seguridad

Los datos se guardan en una base de datos PostgreSQL de acceso restringido, administrada por el staff de PyE. Las claves de los servicios nunca se publican ni se registran.

## Cambios

Si esta política cambia, se actualiza este documento y se avisa en el servidor.

---

# Pingou Privacy Policy

*Effective December 13, 2026.*

Pingou is the bot of the **Programadores y Estudiantes (PyE)** Discord server. It is maintained by the PyE staff and its source code is public at <https://github.com/somospye/pingou>. This policy explains what data it uses, why, for how long, and who it is shared with.

## What data it uses and why

**Community features** (reputation, moderation, invites, job posts, suggestions, starboard, scam and spam protection):

- User, channel and message IDs, reputation points and who gave them, and moderation cases (action, reason and moderator).
- Invites (who invited whom) and the job posts and suggestions people submit.
- To detect repeated spam the bot does not store text: it stores only hashes of the posts, for 7 days.
- Messages with exposed secrets are deleted and not stored.

**AI assistant:**

- **Messages in channels where the bot is present:** text, display name, author ID, channel, the message being replied to, and time. They are used to follow the conversation, decide whether someone is talking to the bot, and answer with context.
- **Reactions to messages**, to learn how its replies were received and adjust when it should speak.
- **Notes about people** that the bot saves when someone shares something about themselves (for example, what they study). At most 8 per person. What someone shares in a DM is only used in their own DM.
- **Image and file attachments:** read to answer, then discarded. They are never stored in the database.
- **Reminders people ask for**, until they are delivered.

Before storing or processing any text, the bot replaces detected keys and passwords with `[CLAVE REDACTADA]`. Technical logs never include message text.

## Retention

- Messages, reactions, delivered reminders and the conversation snippets used for learning are **deleted after 30 days**.
- If you delete a message on Discord, what the bot stored from it is deleted too.
- Notes about a person are kept until that person deletes them (see below).
- Community feature data is kept as long as needed for those features. For example, moderation history is kept as long as it is useful for moderating the server.

## Who it is shared with

We do not sell or share data with advertisers or data brokers. To work, the assistant sends only what is needed to these services:

- **OpenRouter**, and through it the model providers (Relace for text, Wafer for images). They receive the recent conversation and attachments to generate the reply. We only use **zero data retention** providers, and data may not be stored or used to train models.
- **Bing or Tavily** (web search): only the query the bot writes.
- **Jina Reader** (page reading): only the link the bot reads.
- **GitHub API**: only the repository, file or issue address.
- **Wandbox**: only the code snippet the bot decides to run.
- Optional, if enabled: **Groq** (voice message transcription) and **Tenor** (GIFs).

**No server message is ever used to train artificial intelligence models.**

## Your choices

- `/pingou olvidar` → "lo que sabe de mí": deletes what the bot remembers about you.
- `/pingou ignorarme`: the bot stops joining your conversations, deletes what it remembered about you and saves no new notes about you. Your messages are still read under the normal 30-day retention, and it still answers if you talk to it directly.
- If you delete a message, the bot forgets it too.
- For any other request (accessing or deleting your community feature data), open a ticket with the PyE staff on the server or email **[contact email]**.

## Security

Data is stored in a restricted-access PostgreSQL database managed by the PyE staff. Service keys are never published or logged.

## Changes

If this policy changes, this document is updated and the change is announced on the server.
