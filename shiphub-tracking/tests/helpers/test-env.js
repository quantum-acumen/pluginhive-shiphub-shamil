// Dummy values so config/env.js validates when unit tests import service code.
// No real credentials: nothing here ever talks to AWS or Postgres.
Object.assign(process.env, {
    NODE_ENV: 'test',
    LOG_LEVEL: 'error',
    POSTGRES_URI: 'postgresql://user:pass@localhost:5432/shiphub_tracking_test',
    AWS_ACCESS_KEY_ID: 'test-key-id',
    AWS_SECRET_ACCESS_KEY: 'test-secret',
    AWS_REGION: 'ap-southeast-2',
    SHIPMENT_TRACKING_QUEUE_URL: 'http://localhost/queue/tracking-test',
    INTERNAL_API_KEY: 'test-internal-key-not-real',
});
