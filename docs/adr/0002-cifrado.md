# ADR 0002 — Cifrado de los datos guardados

- **Estado**: aceptado
- **Fecha**: 2026-12-25

## Contexto

Los Developer Terms de Discord (sección 5) piden "encryption of the data at rest" para todo lo que
se obtiene de su API, y el formulario de intents privilegiados lo pregunta. Pingou guardaba en texto
plano los mensajes que lee la IA, las sugerencias, los empleos y los motivos de moderación.

## Opciones

| Opción | Qué cubre | Por qué sí o no |
|---|---|---|
| Disco cifrado (LUKS o el del proveedor) | Todo, si roban o desechan el disco | Necesario, pero depende del host y no protege los respaldos ni a quien entra a la base |
| `pgcrypto` | Columnas | La clave y el texto pasan por el servidor de la base |
| `pg_tde` | Tablas enteras | Solo se distribuye para el PostgreSQL de Percona: habría que cambiar el motor en producción |
| Cifrar en el bot | Columnas de texto | La base y sus respaldos nunca ven el texto ni la clave |

## Decisión

Cifrar en el bot el texto que escribe la gente, y pedir disco cifrado en el host para lo demás (IDs,
fechas, contadores), que hace falta en claro para buscar y ordenar.

- AES-256-GCM con un IV aleatorio por valor (`src/core/security/encryption.ts`), el modo que
  recomienda OWASP. Cada valor lleva un identificador de su clave, para poder cambiarla.
- El tipo `encryptedText` de Drizzle cifra y descifra solo. Los repositorios y servicios no cambian.
- `encryptExisting` cifra al arrancar lo que estaba en claro o con una clave vieja. Las tablas salen
  del esquema, y una prueba fija la lista de columnas.
- En producción la clave es obligatoria: guardar en claro sin avisar sería peor que no arrancar.

## Consecuencias

- No se puede buscar por texto en SQL. El historial se descifra por tandas en el bot: con 20.000
  mensajes, una búsqueda sin resultados tarda menos de un segundo.
- `drizzle-kit studio` y cualquier otra herramienta que lea la base ven el texto cifrado.
- Una versión anterior del bot no puede leer los datos ya cifrados.
- Perder la clave es perder el texto guardado.
