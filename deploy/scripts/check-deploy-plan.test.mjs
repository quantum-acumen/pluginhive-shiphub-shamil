// The offline check must catch the mistakes it is there for.
//   node --test deploy/scripts/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkTaskDefinition, checkSharedTaskRoles, checkWorkflow, checkService, checkInfraTemplate, scanForCredentials, run } from './check-deploy-plan.mjs';

const api = () => JSON.parse(fs.readFileSync(new URL('../task-definitions/api.json', import.meta.url), 'utf8'));
const ctx = { kind: 'service', codePorts: { 'shiphub-api': 3000 }, exposed: { 'shiphub-api': [3000] } };
const has = (errors, text) => assert.ok(errors.some((e) => e.includes(text)), `expected "${text}" in:\n${errors.join('\n')}`);

test('the committed plan passes', () => {
    const { errors } = run();
    assert.deepEqual(errors, []);
});

test('the committed api task definition passes on its own', () => {
    assert.deepEqual(checkTaskDefinition(api(), ctx), []);
});

test(':latest is refused', () => {
    const td = api();
    td.containerDefinitions[0].image = td.containerDefinitions[0].image.replace('${GIT_SHA}', 'latest');
    has(checkTaskDefinition(td, ctx), 'never use :latest');
});

test('one role for both jobs is refused', () => {
    const td = api();
    td.taskRoleArn = td.executionRoleArn;
    has(checkTaskDefinition(td, ctx), 'two different roles');
});

test('two services sharing a task role are refused, migrations may share', () => {
    const td = (family, role) => ({ family, taskRoleArn: `arn:aws:iam::123456789012:role/${role}` });
    has(checkSharedTaskRoles([td('shiphub-carrier', 'shiphub-carrier-task'), td('shiphub-carrier-worker', 'shiphub-carrier-task')]),
        'task role shiphub-carrier-task is shared by shiphub-carrier and shiphub-carrier-worker');
    assert.deepEqual(checkSharedTaskRoles([td('shiphub-api-migrate', 'shiphub-migrate-task'), td('shiphub-carrier-migrate', 'shiphub-migrate-task')]), []);
});

test('an api-worker without the api\'s Cloud Map address is refused', () => {
    const td = JSON.parse(fs.readFileSync(new URL('../task-definitions/api-worker.json', import.meta.url), 'utf8'));
    const workerCtx = { kind: 'worker', codePorts: {}, exposed: {} };
    assert.deepEqual(checkTaskDefinition(td, workerCtx), []);
    td.containerDefinitions[0].environment = td.containerDefinitions[0].environment.filter((e) => e.name !== 'API_URL');
    has(checkTaskDefinition(td, workerCtx), 'API_URL must be the api');
});

test('a secret in plain environment is refused', () => {
    const td = api();
    td.containerDefinitions[0].environment.push({ name: 'JWT_SECRET', value: 'oops' });
    has(checkTaskDefinition(td, ctx), 'JWT_SECRET looks like a secret');
});

test('static AWS keys are refused even as secrets', () => {
    const td = api();
    td.containerDefinitions[0].secrets.push({ name: 'AWS_ACCESS_KEY_ID', valueFrom: '/shiphub/prod/aws/key' });
    has(checkTaskDefinition(td, ctx), 'no access keys');
});

test('a port that does not match the code, the health check or the Dockerfile is refused', () => {
    const td = api();
    td.containerDefinitions[0].portMappings[0].containerPort = 8080;
    const errors = checkTaskDefinition(td, ctx);
    has(errors, 'PORT=3000 but containerPort=8080');
    has(errors, 'health check calls port 3000');
    has(errors, 'Dockerfile EXPOSE 3000');
    has(errors, 'listens on 3000 by default');
});

test('a localhost address is refused', () => {
    const td = api();
    td.containerDefinitions[0].environment.find((e) => e.name === 'TRACKING_SERVICE_URL').value = 'http://localhost:3001';
    has(checkTaskDefinition(td, ctx), 'points at a local address');
});

test('a missing database address is refused', () => {
    const td = api();
    td.containerDefinitions[0].secrets = td.containerDefinitions[0].secrets.filter((s) => s.name !== 'PGHOST');
    has(checkTaskDefinition(td, ctx), 'no database address');
});

test('a service without rollback is refused', () => {
    const svc = { taskDefinition: 'shiphub-api', deploymentConfiguration: { deploymentCircuitBreaker: { enable: true, rollback: false } } };
    has(checkService(svc, { file: 'api.json', families: new Set(['shiphub-api']) }), 'rollback');
});

test('a pipeline with stored keys or no CI gate is refused', () => {
    const errors = checkWorkflow('on:\n  push:\n    branches: [main]\njobs:\n  d:\n    steps:\n      - with:\n          aws-access-key-id: x\n');
    has(errors, 'workflow_run');
    has(errors, 'stored AWS keys');
    has(errors, "conclusion == 'success'");
});

test('a literal access key is found', () => {
    has(scanForCredentials('{"k": "AKIAIOSFODNN7EXAMPLE"}', 'x.json'), 'access key id');
});

test('a database connection without verified TLS is refused', () => {
    const td = api();
    const env = td.containerDefinitions[0].environment;
    env.find((e) => e.name === 'PGSSLMODE').value = 'require';
    has(checkTaskDefinition(td, ctx), 'RDS needs verify-full');
    td.containerDefinitions[0].environment = env.filter((e) => !e.name.startsWith('PGSSL'));
    const errors = checkTaskDefinition(td, ctx);
    has(errors, 'PGSSLMODE=undefined');
    has(errors, 'PGSSLROOTCERT must be');
});

test('the infrastructure template must match the plan', () => {
    const template = fs.readFileSync(new URL('../../infra/shiphub.yml', import.meta.url), 'utf8');
    const facts = { logGroups: ['/shiphub/api'], roles: ['shiphub-api-task'], repos: ['shiphub-api'], placeholders: ['API_TARGET_GROUP_ARN'] };
    assert.deepEqual(checkInfraTemplate(template, facts), []);
    has(checkInfraTemplate(template, { ...facts, logGroups: ['/shiphub/nope'] }), 'log group /shiphub/nope');
    has(checkInfraTemplate(template, { ...facts, placeholders: ['NOPE_ARN'] }), 'no output for ${NOPE_ARN}');
    has(checkInfraTemplate(template.replace('ImageTagMutability: IMMUTABLE', 'ImageTagMutability: MUTABLE'), facts), 'IMMUTABLE');
    has(checkInfraTemplate(template.replace(/MasterUserPassword: .*/, "MasterUserPassword: 'hunter2hunter2'"), facts), 'MasterUserPassword');
    has(checkInfraTemplate(template.replace('HealthCheckPath: /health/ready', 'HealthCheckPath: /health/live'), facts), '/health/ready');
});
