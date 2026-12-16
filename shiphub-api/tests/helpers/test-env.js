// Dummy values so config.js validates in unit tests that import services.
// Nothing here is a real secret and no test connects with them. Values that
// are already set in the environment win.
const defaults = {
    NODE_ENV: 'test',
    JWT_SECRET: 'test-jwt-secret-not-real-0123456789abcdef',
    PG_ROOT_PASS: 'test-dummy-value-not-a-real-secret-0000',
    MONGO_ROOT_PASS: 'test-dummy-value-not-a-real-secret-0000',
    MOCK_EXPRESS_API_KEY: 'test-dummy-value-not-a-real-secret-0000',
    SWIFT_POST_API_KEY: 'test-dummy-value-not-a-real-secret-0000',
    MOCK_EXPRESS_WEBHOOK_SECRET: 'test-dummy-value-not-a-real-secret-0000',
    SWIFT_POST_WEBHOOK_SECRET: 'test-dummy-value-not-a-real-secret-0000',
    AWS_ACCESS_KEY_ID: 'test-dummy-value-not-a-real-secret-0000',
    AWS_SECRET_ACCESS_KEY: 'test-dummy-value-not-a-real-secret-0000',
    INTERNAL_API_KEY: 'test-dummy-value-not-a-real-secret-0000',
    AUTH_PRIVATE_KEY: 'test-dummy-value-not-a-real-secret-0000',
    // Never reach a real carrier from a unit test.
    MOCK_EXPRESS_URL: 'http://127.0.0.1:9',
    SWIFT_POST_URL: 'http://127.0.0.1:9',
    CARRIER_TIMEOUT_MS: '500',
};

for (const [name, value] of Object.entries(defaults)) {
    process.env[name] ??= value;
}
