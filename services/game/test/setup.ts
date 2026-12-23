// Test environment: a local PostgreSQL and Valkey/Redis (see README, Testing).
process.env.DATABASE_URL ??= 'postgres://postgres@localhost/inkwheel_test?host=/tmp&port=5433';
process.env.VALKEY_URL ??= 'redis://127.0.0.1:6380/3';
process.env.AUTH_SECRET ??= 'test-secret-test-secret-test-secret-1234';
process.env.PUBLIC_URL ??= 'http://localhost:8080';
process.env.PORT ??= '0';
process.env.KWS_MOCK ??= 'true';
process.env.SAWERIA_STREAM_KEY ??= 'test-stream-key';
process.env.LOG_LEVEL ??= 'warn';
process.env.DEFAULT_COUNTRY ??= 'ID';
process.env.GAME_TIME_SCALE ??= '20';
