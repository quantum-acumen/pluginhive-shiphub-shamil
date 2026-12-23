#!/usr/bin/env node
// Offline check of the ShipHub deployment plan (Day 40). Needs no AWS account,
// no credentials and no network: it only reads files in this repository.
//
//   npm run deploy:check
//
// Exits 1 and lists every problem when the plan would deploy something unsafe
// or broken: a :latest image, one role for both jobs, a secret value in plain
// environment, a port that does not match the code, a missing migration, no
// rollback, a pipeline that runs before CI or uses stored keys.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Placeholders the pipeline fills in when it renders a task definition.
export const ALLOWED_PLACEHOLDERS = new Set(['AWS_ACCOUNT_ID', 'AWS_REGION', 'GIT_SHA']);

// Which source folder builds each ECR repository, so ports can be checked against the code.
export const IMAGES = {
    'shiphub-api': { dir: 'shiphub-api', config: 'shiphub-api/src/core/config/config.js' },
    'shiphub-tracking': { dir: 'shiphub-tracking', config: 'shiphub-tracking/src/config/env.js' },
    'shiphub-tracking-migrate': { dir: 'shiphub-tracking', config: 'shiphub-tracking/src/config/env.js' },
    'shiphub-carrier': { dir: 'shiphub-carrier', config: 'shiphub-carrier/src/config/env.js' },
};

// Task roles that intentionally have no policy: the code makes no AWS calls.
export const EMPTY_TASK_ROLES = new Set(['shiphub-migrate-task', 'shiphub-carrier-task']);

const SECRET_NAME = /(PASS|PASSWORD|SECRET|TOKEN|PRIVATE|API_KEY|INTERNAL_KEY|_URI)$/;
const FARGATE_SIZES = {
    256: [512, 1024, 2048],
    512: [1024, 2048, 3072, 4096],
    1024: [2048, 3072, 4096, 5120, 6144, 7168, 8192],
    2048: Array.from({ length: 13 }, (_, i) => 4096 + i * 1024),
};
const LOCAL = /\b(localhost|127\.0\.0\.1|0\.0\.0\.0:\d)/;

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const roleName = (arn = '') => arn.split('/').pop();
const repoOf = (image = '') => image.split('/').pop().split(':')[0];
const envMap = (c) => Object.fromEntries((c.environment ?? []).map((e) => [e.name, e.value]));

function healthPort(c) {
    const text = (c.healthCheck?.command ?? []).join(' ');
    const m = text.match(/127\.0\.0\.1:(\d+)/);
    return m ? Number(m[1]) : null;
}

/** Problems in one task definition; `kind` is service | worker | migrate. */
export function checkTaskDefinition(td, { kind, file = td.family, codePorts = {}, exposed = {} } = {}) {
    const errors = [];
    const fail = (msg) => errors.push(`${file}: ${msg}`);

    if (!td.requiresCompatibilities?.includes('FARGATE')) fail('requiresCompatibilities must include FARGATE');
    if (td.networkMode !== 'awsvpc') fail('networkMode must be awsvpc (required by Fargate)');
    const cpu = Number(td.cpu);
    const memory = Number(td.memory);
    if (!FARGATE_SIZES[cpu]?.includes(memory)) fail(`cpu ${td.cpu} / memory ${td.memory} is not a valid Fargate size`);

    // Two different roles.
    if (!td.executionRoleArn) fail('executionRoleArn is missing (pull image, read parameters, write logs)');
    if (!td.taskRoleArn) fail('taskRoleArn is missing (what the code may call)');
    if (td.executionRoleArn && td.executionRoleArn === td.taskRoleArn) {
        fail('executionRoleArn and taskRoleArn must be two different roles');
    }
    const taskRole = roleName(td.taskRoleArn);
    if (taskRole && !EMPTY_TASK_ROLES.has(taskRole)) {
        const policy = `deploy/iam/task-role-${taskRole.replace(/^shiphub-/, '').replace(/-task$/, '')}.json`;
        if (!exists(policy)) fail(`task role ${taskRole} has no policy file ${policy}`);
    }

    if (td.containerDefinitions?.length !== 1) fail('expected exactly one container per task definition');
    for (const c of td.containerDefinitions ?? []) {
        // Image: commit SHA, never latest.
        if (!c.image?.endsWith(':${GIT_SHA}')) fail(`image must be tagged :\${GIT_SHA}, got ${c.image}`);
        if (/:latest\b/.test(c.image ?? '')) fail('image must never use :latest');
        if (!/^\$\{AWS_ACCOUNT_ID\}\.dkr\.ecr\.\$\{AWS_REGION\}\.amazonaws\.com\//.test(c.image ?? '')) {
            fail('image must come from this account\'s ECR');
        }

        // Logs.
        const log = c.logConfiguration;
        if (log?.logDriver !== 'awslogs') fail('logConfiguration.logDriver must be awslogs');
        if (!log?.options?.['awslogs-group']?.startsWith('/shiphub/')) fail('awslogs-group must be /shiphub/<service>');
        if (!log?.options?.['awslogs-stream-prefix']) fail('awslogs-stream-prefix is missing');
        if (!log?.options?.['awslogs-region']) fail('awslogs-region is missing');

        // Secrets by name only.
        const env = envMap(c);
        for (const name of Object.keys(env)) {
            if (SECRET_NAME.test(name)) fail(`${name} looks like a secret: move it to "secrets" (SSM by name)`);
            if (/^AWS_(ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN)$/.test(name)) fail(`${name}: no access keys, the task role is used`);
        }
        for (const [name, value] of Object.entries(env)) {
            if (LOCAL.test(value)) fail(`${name}=${value} points at a local address`);
        }
        for (const s of c.secrets ?? []) {
            if (!s.valueFrom?.startsWith('/shiphub/prod/')) fail(`secret ${s.name} must reference an SSM name under /shiphub/prod/, got ${s.valueFrom}`);
            if (/^AWS_(ACCESS_KEY_ID|SECRET_ACCESS_KEY)$/.test(s.name)) fail(`${s.name}: no access keys, the task role is used`);
            if (env[s.name] !== undefined) fail(`${s.name} is set in both environment and secrets`);
        }
        if (!c.secrets?.some((s) => s.name === 'PGHOST' || s.name === 'POSTGRES_URI')) {
            fail('no database address: PGHOST (or POSTGRES_URI) must come from SSM');
        }
        if (env.NODE_ENV !== 'production') fail('NODE_ENV must be production (turns on the fail-fast checks)');

        // Ports and health checks.
        const port = c.portMappings?.[0]?.containerPort;
        if (kind === 'service') {
            if (!port) fail('a service needs a portMapping');
            if (!c.healthCheck) fail('a service needs a healthCheck on its liveness endpoint');
            if (Number(env.PORT) !== port) fail(`PORT=${env.PORT} but containerPort=${port}`);
            if (healthPort(c) !== port) fail(`health check calls port ${healthPort(c)} but containerPort=${port}`);
            if (!/\/health(\/live)?'/.test((c.healthCheck?.command ?? []).join(' '))) {
                fail('health check must call /health/live (liveness), not readiness');
            }
            const repo = repoOf(c.image);
            if (exposed[repo] && !exposed[repo].includes(port)) fail(`Dockerfile EXPOSE ${exposed[repo].join(',')} does not include ${port}`);
            if (codePorts[repo] && codePorts[repo] !== port) {
                fail(`the code listens on ${codePorts[repo]} by default (integer('PORT', ...)) but containerPort=${port}`);
            }
        } else if (port) {
            fail(`a ${kind} must not publish a port`);
        }
        if (kind === 'migrate' && !c.command?.length) fail('a migration task must set its command');
        if (kind === 'migrate' && /db:seed/.test((c.command ?? []).join(' '))) fail('production migrations must not run the demo seeders');
    }

    // Only the placeholders the pipeline knows how to fill.
    for (const [, name] of JSON.stringify(td).matchAll(/\$\{([A-Z0-9_]+)\}/g)) {
        if (!ALLOWED_PLACEHOLDERS.has(name)) fail(`unknown placeholder \${${name}}`);
    }
    return errors;
}

/** Problems in one ECS service definition. */
export function checkService(svc, { file, families }) {
    const errors = [];
    const cb = svc.deploymentConfiguration?.deploymentCircuitBreaker;
    if (!cb?.enable || !cb?.rollback) errors.push(`${file}: deploymentCircuitBreaker must have enable and rollback true`);
    if (!families.has(svc.taskDefinition)) errors.push(`${file}: task definition ${svc.taskDefinition} not found`);
    if (svc.deploymentConfiguration?.minimumHealthyPercent < 100) {
        errors.push(`${file}: minimumHealthyPercent < 100 would stop old tasks before new ones are healthy`);
    }
    return errors;
}

/** Problems in the deploy workflow. */
export function checkWorkflow(text, file = '.github/workflows/deploy.yml') {
    const errors = [];
    const must = (cond, msg) => { if (!cond) errors.push(`${file}: ${msg}`); };
    must(/workflow_run:\s*\n\s*workflows:\s*\[?["']?ShipHub CI/.test(text), 'must trigger on workflow_run of "ShipHub CI"');
    must(/branches:\s*\[?\s*["']?main/.test(text), 'must only run for main');
    must(/conclusion\s*==\s*'success'/.test(text), "must check github.event.workflow_run.conclusion == 'success'");
    must(/id-token:\s*write/.test(text), 'needs permissions id-token: write for OIDC');
    must(/role-to-assume:/.test(text), 'must log in with role-to-assume (OIDC)');
    must(!/aws-access-key-id|aws-secret-access-key|AWS_SECRET_ACCESS_KEY/.test(text), 'must not use stored AWS keys');
    must(!/:latest\b/.test(text), 'must not use :latest');
    must(/head_sha/.test(text), 'images must be tagged with the commit SHA CI tested (workflow_run.head_sha)');
    const migrate = text.search(/run-task/);
    const rollout = text.search(/update-service|deploy-task-definition/);
    must(migrate !== -1, 'must run the migration (ecs run-task)');
    must(migrate === -1 || rollout === -1 || migrate < rollout, 'migration must run before the rollout');
    must(/wait-for-service-stability:\s*true|services-stable/.test(text), 'must wait for the new tasks to become healthy');
    return errors;
}

/** Literal credentials anywhere in the deploy plan. */
export function scanForCredentials(text, file) {
    const errors = [];
    if (/AKIA[0-9A-Z]{16}/.test(text)) errors.push(`${file}: contains an AWS access key id`);
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) errors.push(`${file}: contains a private key`);
    if (/"value":\s*"[A-Za-z0-9+/=_-]{32,}"/.test(text)) errors.push(`${file}: an environment value looks like a secret`);
    return errors;
}

function walk(dir) {
    if (!exists(dir)) return [];
    return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
        const rel = path.join(dir, e.name);
        return e.isDirectory() ? walk(rel) : [rel];
    });
}

function kindOf(family) {
    if (family.endsWith('-migrate')) return 'migrate';
    if (family.endsWith('-worker')) return 'worker';
    return 'service';
}

export function run() {
    const errors = [];
    const passed = [];
    const ok = (msg) => passed.push(msg);

    // Ports the code really listens on, and what each Dockerfile exposes.
    const codePorts = {};
    const exposed = {};
    for (const [repo, { dir, config }] of Object.entries(IMAGES)) {
        const m = read(config).match(/integer\('PORT',\s*(\d+)\)/);
        if (m) codePorts[repo] = Number(m[1]);
        exposed[repo] = [...read(`${dir}/Dockerfile`).matchAll(/EXPOSE\s+(\d+)/g)].map((x) => Number(x[1]));
    }

    const tdFiles = walk('deploy/task-definitions').filter((f) => f.endsWith('.json'));
    const families = new Set();
    const secretNames = new Set();
    for (const file of tdFiles) {
        let td;
        try {
            td = JSON.parse(read(file));
        } catch (e) {
            errors.push(`${file}: not valid JSON (${e.message})`);
            continue;
        }
        families.add(td.family);
        for (const c of td.containerDefinitions ?? []) for (const s of c.secrets ?? []) secretNames.add(s.valueFrom);
        const errs = checkTaskDefinition(td, { kind: kindOf(td.family), file, codePorts, exposed });
        errors.push(...errs);
        if (!errs.length) ok(`${file}: ${kindOf(td.family)}, two roles, SHA image, awslogs, ${td.containerDefinitions[0].secrets.length} secrets by name`);

        // A rendered copy must still be valid JSON with nothing left to fill.
        const rendered = read(file)
            .replaceAll('${AWS_ACCOUNT_ID}', '123456789012')
            .replaceAll('${AWS_REGION}', 'ap-southeast-2')
            .replaceAll('${GIT_SHA}', '0123456789abcdef0123456789abcdef01234567');
        try {
            JSON.parse(rendered);
            if (rendered.includes('${')) errors.push(`${file}: placeholders left after rendering`);
        } catch {
            errors.push(`${file}: invalid JSON after rendering`);
        }
    }

    // Every app that runs in AWS has its migration, and every long-running piece a task definition.
    for (const required of ['shiphub-api', 'shiphub-api-worker', 'shiphub-api-migrate',
        'shiphub-tracking-api', 'shiphub-tracking-worker', 'shiphub-tracking-migrate',
        'shiphub-carrier', 'shiphub-carrier-worker', 'shiphub-carrier-migrate']) {
        if (!families.has(required)) errors.push(`deploy/task-definitions: missing ${required}`);
    }
    ok(`${families.size} task definitions cover every service, worker and migration`);

    // Every SSM name used is documented in the settings table.
    const settings = exists('deploy/settings.md') ? read('deploy/settings.md') : '';
    for (const name of secretNames) {
        if (!settings.includes(name)) errors.push(`deploy/settings.md: parameter ${name} is not in the settings table`);
    }
    ok(`${secretNames.size} SSM parameter names, all listed in deploy/settings.md`);

    for (const file of walk('deploy/services').filter((f) => f.endsWith('.json'))) {
        const errs = checkService(JSON.parse(read(file)), { file, families });
        errors.push(...errs);
        if (!errs.length) ok(`${file}: circuit breaker with rollback`);
    }

    for (const file of walk('deploy/iam').filter((f) => f.endsWith('.json'))) {
        try {
            const doc = JSON.parse(read(file));
            if (doc.Version !== '2012-10-17') errors.push(`${file}: Version must be 2012-10-17`);
            const wild = (doc.Statement ?? []).filter((s) => s.Action === '*' || (Array.isArray(s.Action) && s.Action.includes('*')));
            if (wild.length) errors.push(`${file}: Action "*" is not least privilege`);
        } catch (e) {
            errors.push(`${file}: not valid JSON (${e.message})`);
        }
    }
    ok('IAM policies parse and grant no Action "*"');

    if (exists('.github/workflows/deploy.yml')) {
        const errs = checkWorkflow(read('.github/workflows/deploy.yml'));
        errors.push(...errs);
        if (!errs.length) ok('.github/workflows/deploy.yml: after green CI on main, OIDC, SHA tags, migrate then rollout, waits for healthy');
    } else {
        errors.push('.github/workflows/deploy.yml: missing');
    }

    for (const file of [...walk('deploy'), '.github/workflows/deploy.yml'].filter((f) => /\.(json|ya?ml|md|mjs)$/.test(f))) {
        if (!exists(file) || file.endsWith('check-deploy-plan.mjs') || file.endsWith('.test.mjs')) continue;
        errors.push(...scanForCredentials(read(file), file));
    }
    ok('no access keys, private keys or secret-looking values in deploy/ or the workflow');

    return { errors, passed };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const { errors, passed } = run();
    if (errors.length) {
        console.error(`Deployment plan check FAILED (${errors.length} problem${errors.length > 1 ? 's' : ''}):`);
        for (const e of errors) console.error(`  ✘ ${e}`);
        process.exit(1);
    }
    for (const p of passed) console.log(`  ✔ ${p}`);
    console.log('Deployment plan check passed (offline, no AWS calls).');
}
