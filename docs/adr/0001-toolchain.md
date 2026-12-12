# ADR 0001 — Toolchain del rework

- **Estado**: aceptado
- **Fecha**: 2026-12-05

## Contexto

El código original usaba Seyfert 4, TypeScript 5, dependencias sin tests y estado en memoria para
rate limits, starboard y fuentes de IA. Se reescribió desde cero manteniendo la arquitectura por
capas y la paridad funcional.

## Decisiones

1. **Seyfert 6.0.0** y **TypeScript 7.0.2** (últimas estables). Seyfert 6 mantiene `createEvent`,
   `Command`, `ComponentCommand` y `ModalCommand`; `editResponse` fue reemplazado por
   `editOrReply`. TypeScript 7 compila el proyecto sin cambios de sintaxis.
2. **Bun 1.3.6** como runtime, package manager, test runner y bundler.
3. **Drizzle ORM 0.45** + PostgreSQL 18. Migraciones SQL idempotentes en
   `src/database/migrations.ts` para poder aplicarlas sobre bases nuevas o legacy sin `push`.
4. **PGlite 0.6** para tests de integración en memoria; sin Docker en CI/local.
5. **Contenedor explícito** (`createRuntime`) en lugar de singletons importados: los servicios
   reciben repositorios, clock, logger y `DiscordApi`; los tests usan fakes.
6. **Puertos** (`DiscordApi`, `ChatPort`) para desacoplar Seyfert de la lógica. La IA habla con
   OpenRouter por `fetch` (API compatible con OpenAI): el body fija el proveedor, ZDR y sin respaldo,
   algo que el SDK genérico no expresaba. Ver la sección IA del README.
7. **IA como agente** con herramientas y reglas deterministas alrededor del modelo: redacción de
   secretos, política de contenido, herramientas obligatorias para ciertos pedidos, filtros de
   estilo, validación SSRF y retención de mensajes.
8. **Cobertura** con umbral 85% líneas / 85% funciones; los adaptadores de Discord se cubren con
   tests de handlers + un test de arquitectura que importa todos los módulos.

## Consecuencias

- Mejor testabilidad y menos races (rate limits atómicos, jobs persistidos, starboard en DB).
- Más archivos y wiring explícito; el costo se paga en claridad.
- El mapa de trail-code (`graft/`) es local y no se versiona.
