---
<img src="https://github.com/somospye/.github/blob/e0ab2bf61b679d7746e5c1114baa5f37c354d778/assets/pyebanner.png" />

## Somos la comunidad hispana más grande de **programación** y **estudio** en Discord. [¡Siéntase bienvenido/a!](https://discord.gg/programacion) 😄

<div align="center">
  <img src="assets/Avatar.png" alt="PyEGo Logo" width="150" />
  <h1>Pingou</h1>
  <p>Bot de nuestra comunidad.</p>

[![Discord](https://img.shields.io/discord/768278151435386900?color=5865F2&label=Discord&logo=discord&logoColor=white)](https://discord.gg/programacion)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

</div>

---

**Pingou** es el Asistente de [Programadores y Estudiantes](https://discord.gg/programacion). Este bot se encarga de múltiples tareas para mejorar la experiencia de los usuarios: moderación, reputación, invitaciones, ofertas de empleo, sugerencias y una IA con personalidad propia que lee el canal, usa herramientas y aprende de cómo le va.

## Stack

- **Bun 1.3** como runtime, package manager, test runner y bundler.
- **Seyfert 6** para la API de Discord (comandos, eventos, componentes).
- **TypeScript 7** en modo estricto.
- **PostgreSQL 18** + **Drizzle ORM**.
- **Zod 4** para validar el entorno.
- **GLM 5.3 Flash** por **OpenRouter** (API compatible con OpenAI, sin SDK), solo con proveedores de retención cero (ZDR).
- **Pino 10** para logs estructurados.
- **Biome 2** para lint y formato.
- **Bun test** + **PGlite** para tests rápidos sin Docker.

## Arquitectura

```
src/
  config/        entorno validado + constantes del servidor
  core/          clock, logger, IDs, errores, seguridad, contenedor
  database/      cliente Drizzle, esquema y migraciones idempotentes
  repositories/  acceso a datos (reciben la DB, sin singletons globales)
  services/      reglas de negocio y orquestación (pingou/: la IA)
  discord/       embeds, componentes, custom IDs, adaptadores
  commands/      adaptadores finos de slash/context menu
  events/        handlers de gateway
  components/    botones y modales
  middlewares/   auth y cooldown
  utils/         duración, fechas, texto, sistema
tests/
  unit/ integration/ handlers/ architecture/
```

La composición está en `createRuntime()` (`src/core/container.ts`): construye DB, repositorios,
servicios, la IA (`runtime.pingou`) y scheduler. Los handlers de Discord leen ese runtime; los tests lo
reemplazan con fakes y una base PGlite.

## Requisitos

- Bun 1.3.6+
- PostgreSQL 18 (o Docker)
- Node 22.3+ solo si vas a usar `trail-code`

## Setup

```bash
cp .env.template .env
# completá BOT_TOKEN, POSTGRES_URL y AI_API_KEY (clave de OpenRouter)

docker compose up -d          # PostgreSQL 18
bun install
bun run db:migrate            # migraciones idempotentes
bun run dev
```

### Variables principales

| Variable | Descripción |
|---|---|
| `BOT_TOKEN` | Token del bot (obligatorio). |
| `POSTGRES_URL` | Cadena de conexión (obligatorio). |
| `DATA_ENCRYPTION_KEY` | Cifra en la base el texto que escribe la gente. Obligatoria en producción: `openssl rand -base64 32`. Ver [Cifrado](#cifrado). |
| `PUBLIC_KEY` | Clave pública para el servidor HTTP de Seyfert. |
| `PORT` | Puerto HTTP (default 4444). |
| `AI_API_KEY` | Clave de OpenRouter. Sin ella la IA queda apagada (el resto del bot funciona igual). |
| `AI_BASE_URL` | Default `https://openrouter.ai/api/v1`. |
| `AI_MODEL` | Default `z-ai/glm-5.3-flash`. |
| `AI_TEXT_PROVIDERS` / `AI_VISION_PROVIDERS` | Proveedores de OpenRouter, en orden (default `wafer,cohere,baseten,deepinfra`, todos con retención cero). Nunca usa otros. |
| `AI_DAILY_CALL_LIMIT` / `AI_RPM` | Tope de llamadas al día (default 800; al 80% deja de meterse solo) y por minuto (30). |
| `AI_FORUM_REPLY_MIN` | Minutos sin respuesta para contestar un post del foro (default 15, `0` lo apaga). |
| `AI_AWAY_BREAKS` | Ratos de ausente durante el día (default `true`). |
| `AI_TIMEZONE` | Zona horaria para recordatorios y horas (default `America/Bogota`). |
| `AI_MESSAGE_RETENTION_DAYS` | Días que se guardan los mensajes que lee la IA (default 30). |
| `AI_DATA_DIR` | Carpeta con datos que no van al repo, como `ejemplos.json` (default `data/pingou`). |
| `AI_BOT_ALIASES` | Apodos extra con los que lo llaman, separados por coma. |
| `TAVILY_API_KEY`, `GITHUB_TOKEN`, `GROQ_API_KEY`, `TENOR_API_KEY` | Opcionales: búsqueda web, más cupo en la API de GitHub, transcribir audios y GIFs. |
| `RUN_MIGRATIONS` | Aplica migraciones al arrancar (`true` en Docker). |
| `ENABLE_GUILD_MEMBERS` | Añade el intent privilegiado `GuildMembers`. |
| `ENABLE_MESSAGE_CONTENT` | Añade el intent privilegiado `MessageContent`. |

### Intents

Los intents privilegiados quedan apagados por defecto. Si el bot los declara sin tenerlos
aprobados en el portal de Discord, el gateway se cierra con `4014 Disallowed intents` y el bot no
conecta.

- `ENABLE_GUILD_MEMBERS=true`: bienvenida, restricción de voz a cuentas nuevas e invite log.
- `ENABLE_MESSAGE_CONTENT=true`: sin este intent el bot solo lee el contenido de menciones,
  replies, DMs, mensajes propios y el mensaje objetivo de un menú contextual.

Actívalos solo cuando Discord los apruebe para la aplicación.

## Tests

```bash
bun test                 # unit + integración + handlers
bun run test:coverage    # cobertura con umbral (85% líneas / 85% funciones)
bun run typecheck
bun run lint
bun run verify           # lint + typecheck + tests + build
```

Los tests de DB usan **PGlite** en memoria: no necesitás Docker para correr la suite.
Los tests de handlers usan fakes de `DiscordApi` y de los contextos de Seyfert.

## Migraciones

Las migraciones viven en `src/database/migrations.ts` y son **idempotentes**: se pueden aplicar
sobre una base vacía, dos veces, o sobre el esquema legacy creado con `drizzle-kit push`.
No hay `DROP TABLE` ni renombres. `bun run db:migrate` las aplica y registra en
`__pingou_migrations`.

Para cambios futuros, agregá una nueva entrada a `MIGRATIONS` con SQL aditivo y un test en
`tests/integration/migrations.test.ts`.

## Cifrado

Discord exige cifrar en reposo todo lo que se obtiene de su API
([Developer Terms, sección 5](https://support-dev.discord.com/hc/en-us/articles/8562894815383)).
Hacen falta las dos capas:

1. **El bot cifra el texto** que escribe la gente (mensajes, nombres, notas, sugerencias, empleos,
   motivos de moderación) con AES-256-GCM antes de guardarlo. Protege también los respaldos.
2. **El disco del host cifra el resto** (IDs, fechas, puntos). Eso no lo puede hacer el bot:
   - En Azure los discos administrados ya vienen cifrados. En otros proveedores, revisa su
     documentación.
   - En un servidor propio, usa LUKS. `lsblk -o NAME,TYPE,MOUNTPOINTS` debe mostrar un `crypt`
     encima del disco donde está el volumen de PostgreSQL.

Sobre la clave:

- Se genera una vez con `openssl rand -base64 32` y va en `DATA_ENCRYPTION_KEY`. **Si se pierde, el
  texto guardado no se puede recuperar**: guárdala en un gestor de contraseñas, nunca junto a los
  respaldos de la base.
- El primer arranque con la clave cifra lo que ya estaba guardado.
- Para cambiarla: `DATA_ENCRYPTION_KEY=nueva,vieja`, reinicia y, cuando el log diga
  `database encryption ready`, quita la vieja.
- Con una clave equivocada el bot no arranca, en vez de mezclar datos.

Una columna nueva con texto de la gente se declara con `encryptedText` (no `text`). En SQL no se
puede buscar ni agrupar por ella. Más detalles en
[docs/adr/0002-cifrado.md](docs/adr/0002-cifrado.md).

## IA

La IA de Pingou es un agente con personalidad propia (`src/services/pingou/`). No responde solo a
menciones: lee la charla, decide si le hablan a él y actúa con herramientas.

- **¿Le hablan a él?** Un @, un DM o una respuesta a sus mensajes, siempre. Si solo lo nombran
  ("pingou", "pingu", "pingo", "pinguo", aunque esté mal escrito), el modelo decide con la charla
  si le hablan o solo hablan de él. En hilos donde ya habló, unas reglas deciden si le siguen
  hablando, si es para otra persona o si cierran el tema; el modelo solo decide los casos dudosos.
- **Posts nuevos del foro** (categoría de foros): el aviso dice "alguien ya te atenderá" y debajo
  Pingou lee el título, el mensaje, las imágenes y los archivos, investiga y responde como experto,
  en un solo mensaje y sin jerga de chat.
- **Agente con herramientas**: hablar, reaccionar, quedarse callado, buscar en internet, leer links
  y GitHub, versiones exactas de paquetes, ejecutar código (Wandbox), buscar en el historial,
  recordar cosas de la gente, notas propias, archivos, hilos, encuestas, recordatorios con día y
  hora e info del server. Algunos pedidos lo obligan a usar una herramienta antes de responder
  (qué imprime un código, reglas del server, recomendar cursos, recordatorios...).
- **Voz**: personalidad y guía de cómo se habla en el server (`prompts.ts`), y filtros antes de
  enviar (muletillas de asistente, voseo cuando nadie lo usa, la misma muletilla en cada mensaje,
  frases repetidas).
- **Se mete solo** (solo con `ENABLE_MESSAGE_CONTENT`): espera a que el canal se calle, el modelo
  puntúa si vale la pena y elige un estilo. Mide cómo le fue (respuestas, reacciones, que lo
  manden a callar), ajusta cuándo se mete en cada canal y cada pocas intervenciones reflexiona y
  escribe lecciones. Solo le pregunta al modelo si hay una señal (una pregunta, un error, un link,
  lo nombran o, para reaccionar, risas) y como mucho una vez cada 10 min por canal.
- **Ritmo de chat**: "escribiendo..." aparece solo cuando ya decidió mandar algo y dura según el
  largo; cada línea sale como un mensaje aparte (el código y las listas van enteros). El modelo
  razona en "low" para conversar (2-4 s por respuesta) y en "high" para foros y preguntas difíciles.
- **Comandos**: `/pingou aprendido | callate | nivel | canal | excluir | dato | olvidar |
  reflexionar | ignorarme`. Los que cambian ajustes son solo para admins y mods.

Privacidad y seguridad:

- **Sin entrenamiento**: cada petición va con `provider.zdr = true`, `data_collection: "deny"` y
  `allow_fallbacks: false`. OpenRouter solo usa los proveedores de la lista.
- **Claves**: todo lo que entra pasa por `redactSecrets` antes de guardarse o llegar al modelo. Los
  logs nunca llevan el texto de la gente.
- **Retención**: los mensajes que lee se borran a los `AI_MESSAGE_RETENTION_DAYS` días. Si alguien
  borra un mensaje en Discord, también se borra aquí. `/pingou olvidar` borra los mensajes y las
  notas de una persona. `/pingou ignorarme` hace lo mismo y además deja de guardar lo que escriba,
  salvo cuando le habla al bot.
- **Pedidos dañinos**: `screenInput` detecta los casos claros (malware, autolesión...) y el modelo
  contesta que no, a su manera. Los links internos o privados no se leen.

Datos reales del server: los fragmentos de charlas que usa como ejemplo de voz no van al repo. Si
existe `AI_DATA_DIR/ejemplos.json` (una lista de `{ "situacion", "canal", "lineas" }`), los usa; si
no, funciona igual.

## Código y commits

- Formato y lint con Biome: `bun run lint:fix`.
- Commits convencionales (`feat:`, `fix:`, `chore:`...) validados por commitlint/lefthook.
- Ramas: `main` es producción; trabajá en una rama y abrí PR.

## Mapa del código (trail-code)

El repo está preparado para [`trail-code`](https://github.com/jastorgalj/Trail-Code):

```bash
trail build --no-semantic   # crea graft/ (ignorado por git)
trail ask "cómo se calcula la reputación"
trail callers resolveTier
trail map
```

Ver [`AGENTS.md`](./AGENTS.md) para las instrucciones que reciben los agentes.

## Contribuir

¡Las contribuciones son bienvenidas! Si quieres ayudar a mejorar el bot de nuestra comunidad, revisa nuestra [Guía de Contribución](./CONTRIBUTING.md).

## Licencia

MIT. Ver [`LICENSE`](./LICENSE).
