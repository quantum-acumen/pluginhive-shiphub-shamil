import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRETS_DIR = path.join(ROOT_DIR, 'secrets');

const SECRET_FILES = [
  'pg_root_pass', 'mongo_root_pass', 'jwt_secret',
  'mock_express_api_key', 'swift_post_api_key',
  'mock_express_webhook_secret', 'swift_post_webhook_secret',
  'aws_access_key', 'aws_secret_key', 'auth_private_key_b64'
];

const ENV_MAPPINGS = [
    { example: 'env/development.env.example', target: 'env/development.env' },
    { example: 'env/test.env.example', target: 'env/test.env' },
    { example: 'env/production.env.example', target: 'env/production.env' },

    { example: 'shiphub-carrier/env/development.env.example', target: 'shiphub-carrier/env/development.env' },
    { example: 'shiphub-carrier/env/test.env.example', target: 'shiphub-carrier/env/test.env' },
    { example: 'shiphub-carrier/env/production.env.example', target: 'shiphub-carrier/env/production.env' },

    { example: 'shiphub-web/.env.example', target: 'shiphub-web/.env' },

    { example: 'env/e2e.env.example', target: 'env/.env.e2e' },


];

function generatePassword(bytes = 18) {
    // Base64url produces URL-safe characters (A-Z, a-z, 0-9, -, _) with no trailing '='
    return crypto.randomBytes(bytes).toString('base64url');
}

// lib/password.js base64-decodes this secret and uses it as a PEM RSA private
// key, so it cannot be a random string like the other secrets.
function generateRsaPrivateKeyB64() {
    const { privateKey } = crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    return Buffer.from(privateKey, 'utf8').toString('base64');
}

function initSecrets() {
    fs.mkdirSync(SECRETS_DIR, { recursive: true });

    for (const name of SECRET_FILES) {
        const filePath = path.join(SECRETS_DIR, name);
        if (fs.existsSync(filePath)) {
            console.log(`⏭️  Skipped secrets/${name} (already exists)`);
            continue;
        }

        const value = name === 'auth_private_key_b64' ? generateRsaPrivateKeyB64() : generatePassword();
        fs.writeFileSync(filePath, value, { mode: 0o600 });
        console.log(`✅ Created secrets/${name}`);
    }
}

function initEnvFiles() {
    for (const { example, target } of ENV_MAPPINGS) {
        const examplePath = path.join(ROOT_DIR, example);
        const targetPath = path.join(ROOT_DIR, target);

        if (!fs.existsSync(examplePath)) {
            console.warn(`⚠️  Missing example file: ${example}`);
            continue;
        }

        if (fs.existsSync(targetPath)) {
        console.log(`⏭️  Skipped ${target} (already exists)`);
        continue;
        }

        fs.copyFileSync(examplePath, targetPath);
        console.log(`✅ Created ${target} from ${example}`);
    }
}

console.log('Initializing local secrets and environment files...\n');
initSecrets();
initEnvFiles();
console.log('\nDone! You can now run: docker compose up -d --build');
