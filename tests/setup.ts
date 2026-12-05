process.env["NODE_ENV"] = "test";
process.env["BOT_TOKEN"] ??= "test-token";
process.env["POSTGRES_URL"] ??= "postgres://test:test@127.0.0.1:5432/test";
process.env["LOG_LEVEL"] = "silent";
