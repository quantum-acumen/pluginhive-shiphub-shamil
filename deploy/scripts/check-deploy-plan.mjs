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

// Day 42: every service and worker runs this collector next to the app.
export const COLLECTOR = {
    name: 'otel-collector',
    image: '${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/shiphub-otel-collector:${GIT_SHA}',
    logGroup: '/shiphub/otel-collector',
    endpoint: 'http://localhost:4318',
    maxMemory: 128,
};

// Task roles that intentionally have no policy: the code makes no AWS calls.
export const EMPTY_TASK_ROLES = new Set(['shiphub-migrate-task', 'shiphub-carrier-task', 'shiphub-carrier-worker-task']);

// Where every Dockerfile puts the AWS RDS CA bundle.
// The api-worker reaches the api here (Cloud Map name, api containerPort).
export const API_INTERNAL_URL = 'http://api.shiphub.local:3000';
export const RDS_CA_BUNDLE = '/app/certs/rds-global-bundle.pem';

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

/**
 * Problems between the CloudFormation template (infra/shiphub.yml) and the
 * plan: every log group, role, ECR repository and service placeholder the
 * task and service definitions use must be created or output by the stack.
 * Text checks only, so no YAML parser is needed.
 */
export function checkInfraTemplate(text, { logGroups = [], roles = [], repos = [], placeholders = [] } = {}) {
    const errors = [];
    const fail = (msg) => errors.push(`infra/shiphub.yml: ${msg}`);
    const values = (key) => [...text.matchAll(new RegExp(`${key}: ([^\\s,}]+)`, 'g'))].map((m) => m[1]);

    const groups = new Set(values('LogGroupName'));
    for (const g of logGroups) if (!groups.has(g)) fail(`log group ${g} (used by a task definition) is not created`);
    for (const block of text.split(/\n(?=  \w+:\n    Type: )/)) {
        if (block.includes('AWS::Logs::LogGroup') && !block.includes('RetentionInDays')) fail('a log group has no RetentionInDays');
    }

    const roleNames = new Set(values('RoleName'));
    for (const r of roles) if (!roleNames.has(r)) fail(`IAM role ${r} (used by a task definition) is not created`);

    const repoNames = values('RepositoryName');
    for (const r of repos) if (!repoNames.includes(r)) fail(`ECR repository ${r} (used by a task definition) is not created`);
    const immutable = values('ImageTagMutability').filter((v) => v === 'IMMUTABLE').length;
    if (immutable !== repoNames.length) fail(`${repoNames.length} ECR repositories but ${immutable} with ImageTagMutability: IMMUTABLE`);

    // Outputs are PascalCase, placeholders SCREAMING_SNAKE: compare without case and "_".
    const outputs = new Set([...(text.split('\nOutputs:\n')[1] ?? '').matchAll(/^  (\w+):/gm)].map((m) => m[1].toUpperCase()));
    for (const p of placeholders) if (!outputs.has(p.replaceAll('_', ''))) fail(`no output for \${${p}} (deploy/services)`);

    if (!/HealthCheckPath: \/health\/ready\b/.test(text)) fail('the ALB target group must check /health/ready');
    if (!/MasterUserPassword: '\{\{resolve:ssm-secure:\/shiphub\/prod\/[^}]+\}\}'/.test(text)) {
        fail('MasterUserPassword must be read by name from SSM ({{resolve:ssm-secure:/shiphub/prod/...}})');
    }
    if (!/rds\.force_ssl: '1'/.test(text)) fail("the DB parameter group must set rds.force_ssl: '1'");
    if (/PubliclyAccessible: true/.test(text)) fail('RDS must not be publicly accessible');
    return errors;
}

/** Problems in one task definition; `kind` is service | worker | migrate | seed. */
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

    // The app is container [0] (the scripts read it there). Services and
    // workers also run the collector sidecar; one-off tasks do not.
    const [app, ...sidecars] = td.containerDefinitions ?? [];
    const longRunning = kind === 'service' || kind === 'worker';
    if (!app) fail('no container definitions');
    if (app && app.essential !== true) fail(`the app container ${app.name} must be essential`);
    if (longRunning) {
        if (sidecars.length !== 1) fail(`expected the app and one ${COLLECTOR.name} sidecar, got ${sidecars.length} sidecar(s)`);
        for (const sidecar of sidecars) errors.push(...checkCollectorSidecar(sidecar, { file, app, kind }));
    } else if (sidecars.length) {
        fail('a one-off task runs one container only (no collector)');
    }
    for (const c of app ? [app] : []) {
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
            // The collector runs in the same task, so localhost is right for it.
            if (name === 'OTEL_EXPORTER_OTLP_ENDPOINT' && value === COLLECTOR.endpoint) continue;
            if (LOCAL.test(value)) fail(`${name}=${value} points at a local address`);
        }
        if (longRunning) {
            if (env.OTEL_EXPORTER_OTLP_ENDPOINT !== COLLECTOR.endpoint) {
                fail(`OTEL_EXPORTER_OTLP_ENDPOINT must be ${COLLECTOR.endpoint} (the sidecar), got ${env.OTEL_EXPORTER_OTLP_ENDPOINT}`);
            }
            if (env.OTEL_SDK_DISABLED === 'true') fail('OTEL_SDK_DISABLED=true: tracing is off, nothing reaches X-Ray');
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
        // The worker tells the api to push live updates to sellers. Without
        // API_URL it falls back to the Compose name http://api:3000, which
        // does not resolve in AWS ([SocketNotify] ... fetch failed).
        // Exactly, port included: Day 42 break 2 deployed :3001, which the
        // old "any port" rule passed; the rollout completed and sellers got
        // no live updates.
        if (td.family === 'shiphub-api-worker' && env.API_URL !== API_INTERNAL_URL) {
            fail(`API_URL must be the api's Cloud Map address ${API_INTERNAL_URL} (got ${env.API_URL ?? 'nothing'}) so live updates reach sellers`);
        }
        // PostgreSQL over TLS with the RDS certificate verified (Day 41). The image
        // carries the AWS bundle at this path (see each Dockerfile).
        if (env.PGSSLMODE !== 'verify-full') fail(`PGSSLMODE=${env.PGSSLMODE} but RDS needs verify-full (TLS with the certificate checked)`);
        if (env.PGSSLROOTCERT !== RDS_CA_BUNDLE) fail(`PGSSLROOTCERT must be ${RDS_CA_BUNDLE} (the AWS RDS CA bundle in the image)`);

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
        // Without a health check ECS reports a task's health as UNKNOWN, so the
        // dashboard's healthy-task count (shiphub-healthy-tasks) never counts it.
        if (kind === 'worker') {
            const metricsPort = Number(env.METRICS_PORT ?? 9464);
            if (!c.healthCheck) fail(`a worker needs a healthCheck on its metrics port ${metricsPort}, or ECS never reports it HEALTHY`);
            else if (healthPort(c) !== metricsPort) fail(`health check calls port ${healthPort(c)} but the worker serves metrics on ${metricsPort}`);
        }
        if (kind === 'migrate' && !c.command?.length) fail('a migration task must set its command');
        if (kind === 'migrate' && /db:seed/.test((c.command ?? []).join(' '))) fail('production migrations must not run the demo seeders');
        // The Day 41 demo seed is a one-off, run by hand (deploy.sh seed), never by the pipeline.
        if (kind === 'seed') {
            if (!/^npm run db:seed$/.test((c.command ?? []).at(-1) ?? '')) fail('a demo seed task must run only "npm run db:seed"');
            for (const name of ['ADMIN_PASSWORD', 'SEED_SELLER_PASSWORD']) {
                if (!c.secrets?.some((s) => s.name === name)) fail(`a demo seed task must read ${name} from SSM (the defaults are in Git)`);
            }
        }
    }

    // Only the placeholders the pipeline knows how to fill.
    for (const [, name] of JSON.stringify(td).matchAll(/\$\{([A-Z0-9_]+)\}/g)) {
        if (!ALLOWED_PLACEHOLDERS.has(name)) fail(`unknown placeholder \${${name}}`);
    }
    return errors;
}

/**
 * The collector sidecar: pinned image from our ECR, not essential (a broken
 * collector loses telemetry, never orders), small, own logs, nothing to wait
 * for, nothing published, scraping only its own task.
 */
export function checkCollectorSidecar(c, { file = 'task definition', app = {}, kind = 'service' } = {}) {
    const errors = [];
    const fail = (msg) => errors.push(`${file}: ${msg}`);
    if (c.name !== COLLECTOR.name) fail(`the sidecar must be named ${COLLECTOR.name}, got ${c.name}`);
    if (c.essential !== false) fail(`${COLLECTOR.name} must have "essential": false (telemetry must never stop the service)`);
    if (c.image !== COLLECTOR.image) fail(`${COLLECTOR.name} image must be ${COLLECTOR.image}, got ${c.image}`);
    if (!(Number(c.memory) > 0 && Number(c.memory) <= COLLECTOR.maxMemory)) fail(`${COLLECTOR.name} needs a hard "memory" limit of at most ${COLLECTOR.maxMemory} MiB`);
    const log = c.logConfiguration;
    if (log?.logDriver !== 'awslogs' || log?.options?.['awslogs-group'] !== COLLECTOR.logGroup || !log?.options?.['awslogs-stream-prefix']) {
        fail(`${COLLECTOR.name} must log to ${COLLECTOR.logGroup} with awslogs and a stream prefix`);
    }
    if (c.portMappings?.length) fail(`${COLLECTOR.name} must not publish ports (it listens on 127.0.0.1)`);
    if (c.secrets?.length) fail(`${COLLECTOR.name} needs no secrets`);
    if ((app.dependsOn ?? []).some((d) => d.containerName === COLLECTOR.name)) fail(`the app must not wait for ${COLLECTOR.name}`);
    const env = envMap(c);
    if (!env.SHIPHUB_SERVICE) fail(`${COLLECTOR.name} needs SHIPHUB_SERVICE (the service dimension)`);
    if (!env.AWS_REGION) fail(`${COLLECTOR.name} needs AWS_REGION`);
    const appEnv = envMap(app);
    const metricsPort = kind === 'service' ? app.portMappings?.[0]?.containerPort : Number(appEnv.METRICS_PORT ?? 9464);
    if (env.SHIPHUB_METRICS_TARGET !== `localhost:${metricsPort}`) {
        fail(`SHIPHUB_METRICS_TARGET must be localhost:${metricsPort} (this task's own /metrics), got ${env.SHIPHUB_METRICS_TARGET}`);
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

/**
 * Every long-running service and worker has its own task role, so a
 * permission added for one never reaches another. One-off migrations may share.
 */
export function checkSharedTaskRoles(taskDefinitions) {
    const owners = new Map();
    for (const td of taskDefinitions) {
        if (kindOf(td.family) === 'migrate' || !td.taskRoleArn) continue;
        const role = roleName(td.taskRoleArn);
        owners.set(role, [...(owners.get(role) ?? []), td.family]);
    }
    return [...owners]
        .filter(([, families]) => families.length > 1)
        .map(([role, families]) => `deploy/task-definitions: task role ${role} is shared by ${families.join(' and ')}; give each service its own`);
}

function walk(dir) {
    if (!exists(dir)) return [];
    return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
        const rel = path.join(dir, e.name);
        return e.isDirectory() ? walk(rel) : [rel];
    });
}

function kindOf(family) {
    if (family.endsWith('-demo-seed')) return 'seed';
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
    for (const dir of new Set(Object.values(IMAGES).map((i) => i.dir))) {
        if (read(`${dir}/Dockerfile`).includes(RDS_CA_BUNDLE)) ok(`${dir}/Dockerfile: puts the RDS CA bundle at ${RDS_CA_BUNDLE}`);
        else errors.push(`${dir}/Dockerfile: does not put the RDS CA bundle at ${RDS_CA_BUNDLE} (PostgreSQL TLS cannot verify RDS)`);
    }

    const tdFiles = walk('deploy/task-definitions').filter((f) => f.endsWith('.json'));
    const families = new Set();
    const secretNames = new Set();
    const usedRoles = new Set();
    const usedLogGroups = new Set();
    const usedRepos = new Set();
    const placeholders = new Set();
    for (const file of tdFiles) {
        let td;
        try {
            td = JSON.parse(read(file));
        } catch (e) {
            errors.push(`${file}: not valid JSON (${e.message})`);
            continue;
        }
        families.add(td.family);
        for (const arn of [td.executionRoleArn, td.taskRoleArn]) if (arn) usedRoles.add(roleName(arn));
        for (const c of td.containerDefinitions ?? []) {
            if (c.logConfiguration?.options?.['awslogs-group']) usedLogGroups.add(c.logConfiguration.options['awslogs-group']);
            usedRepos.add(repoOf(c.image));
        }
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

    const sharedRoles = checkSharedTaskRoles(tdFiles.flatMap((f) => {
        try { return [JSON.parse(read(f))]; } catch { return []; }
    }));
    errors.push(...sharedRoles);
    if (!sharedRoles.length) ok('every service and worker has its own task role');

    // Every SSM name used is documented in the settings table.
    const settings = exists('deploy/settings.md') ? read('deploy/settings.md') : '';
    for (const name of secretNames) {
        if (!settings.includes(name)) errors.push(`deploy/settings.md: parameter ${name} is not in the settings table`);
    }
    ok(`${secretNames.size} SSM parameter names, all listed in deploy/settings.md`);

    for (const file of walk('deploy/services').filter((f) => f.endsWith('.json'))) {
        for (const m of read(file).matchAll(/\$\{(\w+)\}/g)) placeholders.add(m[1]);
        const errs = checkService(JSON.parse(read(file)), { file, families });
        errors.push(...errs);
        if (!errs.length) ok(`${file}: circuit breaker with rollback`);
    }

    if (exists('infra/shiphub.yml')) {
        const errs = checkInfraTemplate(read('infra/shiphub.yml'), {
            logGroups: [...usedLogGroups], roles: [...usedRoles], repos: [...usedRepos], placeholders: [...placeholders],
        });
        errors.push(...errs);
        if (!errs.length) ok(`infra/shiphub.yml: creates ${usedLogGroups.size} log groups, ${usedRoles.size} roles, ${usedRepos.size} immutable ECR repositories and outputs ${placeholders.size} service placeholders`);
    } else {
        errors.push('infra/shiphub.yml: missing (the infrastructure must be code)');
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

    for (const file of [...walk('deploy'), ...walk('infra'), '.github/workflows/deploy.yml'].filter((f) => /\.(json|ya?ml|md|mjs)$/.test(f))) {
        if (!exists(file) || file.endsWith('check-deploy-plan.mjs') || file.endsWith('.test.mjs')) continue;
        errors.push(...scanForCredentials(read(file), file));
    }
    ok('no access keys, private keys or secret-looking values in deploy/, infra/ or the workflow');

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
