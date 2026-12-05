# AGENTS.md

Instrucciones para agentes que trabajen en este repo.

## Mapa del código

Este repositorio usa [trail-code](https://github.com/jastorgalj/Trail-Code). Antes de grepear o
abrir archivos a ciegas:

```bash
trail build --no-semantic   # solo la primera vez o tras cambios grandes
trail ask "dónde se valida el límite de moderación"
trail callers resolveTier --direction all
trail map
```

El cache vive en `graft/` y está ignorado por git. No lo commitees.

## Reglas

- Bun 1.3+, TypeScript estricto, Seyfert 6, Drizzle, Zod, Pino.
- `bun run verify` debe pasar antes de dar una tarea por terminada.
- Todo cambio de comportamiento lleva test (unit o handler).
- No usar `any`, `@ts-ignore`, `console.log` en `src/` (usar `runtime.logger`).
- No tocar `main`; trabajar en ramas y commits convencionales.
- No loguear claves ni contenido de usuarios. La redacción de secretos es obligatoria.
- Las migraciones son aditivas e idempotentes; nunca `DROP`/renombrar en producción.
- Los handlers de Discord son adaptadores: la lógica va en `src/services`.
