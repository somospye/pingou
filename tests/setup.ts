import { setDataCipher } from "@/core/security/encryption";
import { testCipher } from "./helpers/encryption";

process.env.NODE_ENV = "test";
process.env.BOT_TOKEN ??= "test-token";
process.env.POSTGRES_URL ??= "postgres://test:test@127.0.0.1:5432/test";
process.env.LOG_LEVEL = "silent";

// Todas las pruebas de base corren con el cifrado puesto, como en producción
setDataCipher(testCipher);
