// Day 44: the runbook check refuses every way the runbook and the alarms drift apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alarmsIn, sectionsIn, commandsIn, subcommandsOf, check, run, PARTS } from './check-runbook.mjs';

const template = (name, first = './deploy/scripts/verify.sh services') => `
Resources:
  A:
    Type: AWS::CloudWatch::Alarm
    Properties:
      AlarmName: ${name}
      AlarmDescription: >-
        Runbook: docs/RUNBOOK.md#${name}. First: \`${first}\`.
        Something is wrong.
      Threshold: 1
`;
const section = (name, steps = '1. `./deploy/scripts/verify.sh services`') =>
    `### ${name}\n\n${PARTS.filter((p) => p !== 'Steps').map((p) => `**${p}** text.\n`).join('')}**Steps**\n${steps}\n`;
const runbook = (...sections) => `# Runbook\n\n## Alarms\n\n${sections.join('\n')}\n## Recipes\n`;
const env = {
    exists: (f) => ['deploy/scripts/verify.sh', 'deploy/scripts/deploy.sh'].includes(f),
    read: () => 'main() {\n    case "$cmd" in\n        services|targets|all) ;;\n    esac\n}\n',
    npmScripts: new Set(['deploy:check']),
    awsHelp: null,
};
const has = (errors, text) => assert.ok(errors.some((e) => e.includes(text)), `expected "${text}" in:\n${errors.join('\n')}`);

test('the committed templates and runbook pass', () => {
    const { errors, alarms } = run();
    assert.deepEqual(errors, []);
    assert.ok(alarms.length >= 8, `${alarms.length} alarms`);
});

test('an alarm, its section and its commands that agree pass', () => {
    assert.deepEqual(check({ templates: [{ file: 't', text: template('a-x') }], runbook: runbook(section('a-x')), ...env }).errors, []);
});

test('an alarm without a section is refused', () => {
    has(check({ templates: [{ file: 't', text: template('a-x') }], runbook: runbook(), ...env }).errors, 'alarm a-x has no section');
});

test('a section without an alarm is refused', () => {
    has(check({ templates: [], runbook: runbook(section('a-gone')), ...env }).errors, 'section "### a-gone" has no alarm');
});

test('a section missing one of its five parts is refused', () => {
    const text = runbook(section('a-x').replace('**Who is hurt**', '**Who**'));
    has(check({ templates: [{ file: 't', text: template('a-x') }], runbook: text, ...env }).errors, 'has no "**Who is hurt**" part');
});

test('a description that does not start with its runbook section is refused', () => {
    const text = template('a-x').replace('Runbook: docs/RUNBOOK.md#a-x. ', '');
    has(check({ templates: [{ file: 't', text }], runbook: runbook(section('a-x')), ...env }).errors, "description must start");
});

test('a command that does not exist is refused: script, subcommand, npm script', () => {
    const steps = '```sh\n./deploy/scripts/nope.sh go\n./deploy/scripts/verify.sh everything\nnpm run docs:missing\n```';
    const { errors } = check({ templates: [{ file: 't', text: template('a-x', './deploy/scripts/verify.sh nope') }], runbook: runbook(section('a-x', steps)), ...env });
    has(errors, 'deploy/scripts/nope.sh does not exist');
    has(errors, 'has no subcommand "everything"');
    has(errors, 'npm script "docs:missing"');
    has(errors, "a-x's first command");
});

test('parsing: folded descriptions, sections, commands and subcommands', () => {
    assert.equal(alarmsIn(template('a-x'))[0].description.startsWith('Runbook: docs/RUNBOOK.md#a-x. First:'), true);
    assert.deepEqual([...sectionsIn(runbook(section('a'), section('b'))).keys()], ['a', 'b']);
    assert.deepEqual(commandsIn('Run `./deploy/scripts/verify.sh all` then\n```sh\nGIT_SHA=x ./deploy/scripts/verify.sh all   # note\necho hi\n```'),
        ['GIT_SHA=x ./deploy/scripts/verify.sh all', './deploy/scripts/verify.sh all']);
    assert.deepEqual([...subcommandsOf('x\nmain() {\n  case "$c" in\n    a|b-c) ;;\n    d) ;;\n  esac\n}')], ['a', 'b-c', 'd']);
});
