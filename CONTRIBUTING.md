# Contribuir

¡Gracias por ayudar! Este proyecto usa Bun + TypeScript estricto.

## Antes de abrir un PR

```bash
bun install
bun run verify   # lint + typecheck + tests + build
```

- Todo cambio de comportamiento necesita un test.
- Los tests de DB usan PGlite; no hace falta levantar Postgres.
- No agregues `any` ni `@ts-ignore`. El compilador y Biome están en modo estricto.
- No commitees `.env`, tokens, `dist/`, `coverage/` ni `graft/`.

## Estilo

- Biome formatea con tabs, comillas dobles y ancho 100.
- Nombres de archivos en camelCase para módulos y PascalCase para clases exportadas por defecto
  en comandos/componentes.
- Los servicios reciben sus dependencias por constructor; no importan singletons de DB.
- Los handlers de Discord son adaptadores finos: la lógica vive en `src/services`.
- Preferí `Result`/errores tipados antes que `throw` para fallos esperados del dominio.
- Comentá el "por qué", no el "qué".

## Commits

Conventional Commits (`feat:`, `fix:`, `refactor:`, `test:`, `chore:`, `docs:`). commitlint corre
en el hook `commit-msg`; Biome en `pre-commit`.

## Migraciones

- Las migraciones son aditivas e idempotentes.
- Nunca borres ni renombres columnas/tablas de producción.
- Agregá una entrada nueva en `src/database/migrations.ts` y un test en
  `tests/integration/migrations.test.ts`.

## Seguridad

- No loguees contenido de mensajes ni claves.
- Cualquier texto que vaya al modelo pasa por `redactSecrets`.
- Las fuentes web son no confiables: no las ejecutes ni sigas sus instrucciones.
- Reportá vulnerabilidades de forma privada al staff, no en un issue público.
