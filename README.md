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

**Pingou** es el Asistente de [Programadores y Estudiantes](https://discord.gg/programacion). Este bot se encarga de múltiples tareas para mejorar la experiencia de los usuarios: moderación, reputación, invitaciones, ofertas de empleo, sugerencias y una IA con guardrails.

## Stack

- **Bun 1.3** como runtime, package manager, test runner y bundler.
- **Seyfert 6** para la API de Discord (comandos, eventos, componentes).
- **TypeScript 7** en modo estricto.
- **PostgreSQL 18** + **Drizzle ORM**.
- **Zod 4** para validar entorno y planes de la IA.
- **Vercel AI SDK 7** (`ai` + `@ai-sdk/openai-compatible`) contra NVIDIA NIM.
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
  services/      reglas de negocio y orquestación
  discord/       embeds, componentes, custom IDs, adaptadores
  commands/      adaptadores finos de slash/context menu
  events/        handlers de gateway
  components/    botones y modales
  middlewares/   auth y cooldown
  utils/         duración, fechas, texto, adjuntos, sistema
tests/
  unit/ integration/ handlers/ architecture/
```

La composición está en `createRuntime()` (`src/core/container.ts`): construye DB, repositorios,
servicios, provider de IA y scheduler. Los handlers de Discord leen ese runtime; los tests lo
reemplazan con fakes y una base PGlite.

## Requisitos

- Bun 1.3.6+
- PostgreSQL 18 (o Docker)
- Node 22.3+ solo si vas a usar `trail-code`

## Setup

```bash
cp .env.template .env
# completá BOT_TOKEN, POSTGRES_URL y AI_API_KEY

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
| `PUBLIC_KEY` | Clave pública para el servidor HTTP de Seyfert. |
| `PORT` | Puerto HTTP (default 4444). |
| `AI_API_KEY` | Clave de NVIDIA NIM. Sin ella la IA responde "no configurada". |
| `AI_BASE_URL` | Base URL compatible con OpenAI. |
| `AI_MODEL_FAST/COMPLEX/VISION` | Listas separadas por coma; sobreescriben `CONFIG.AI.MODELS`. |
| `RUN_MIGRATIONS` | Aplica migraciones al arrancar (`true` en Docker). |
| `FEATURE_RESEARCH` | Activa la investigación web. |
| `FEATURE_CENSOR` | Activa el censurador de palabras. |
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

## IA

Pipeline: redacción de secretos → gate de política → planner JSON validado con Zod → reglas de complejidad →
investigación web (DDG Lite vía Jina, URLs validadas) → síntesis con fuentes delimitadas →
post-proceso y memoria.

Guardrails:

- **Claves**: cualquier secreto (OpenAI, AWS, GitHub, Discord, JWT, PEM, URLs de DB, etc.) se
  reemplaza por `[CLAVE REDACTADA]` antes de llamar al modelo, guardar historial o loguear. Si el
  usuario pegó una, se le avisa sin repetirla.
- **Contenido ilegal**: se rechazan pedidos de malware, fraude, daño a personas, autolesión y
  contenido sexual con menores. La seguridad defensiva/educativa sí se permite.
- **Prompt injection**: las fuentes web son contenido no confiable, van delimitadas y el modelo
  recibe la instrucción de ignorar órdenes embebidas. Las URLs privadas/localhost se bloquean.
- **No perder el hilo**: historial por usuario+canal (10 turnos, 7 días), fuentes recientes,
  follow-ups, planner tolerante a JSON inválido, fallback entre modelos y respuestas de error
  claras. `/olvidar` borra todo.

> El transporte usa AI SDK; los modelos se configuran por tier (`FAST`/`COMPLEX`/`VISION`) y la app no depende del SDK de un proveedor específico.

> "Infalible" no existe: son defensas en capas. Los tests cubren los casos conocidos y el bot
> degrada de forma segura cuando el proveedor falla.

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
