#!/usr/bin/env node
// Day 44: the runbook and the alarms must agree (offline, no AWS). Fails when
//   - an alarm in the templates has no section in docs/RUNBOOK.md,
//   - an alarm section in the runbook has no alarm,
//   - an alarm section lacks one of its five parts,
//   - an alarm's description does not start with its runbook section and a
//     first command: Runbook: docs/RUNBOOK.md#<alarm>. First: `<command>`.
//   - a command named in the runbook (or as an alarm's first command) does
//     not exist: a missing script, a subcommand the script does not accept,
//     or an npm script package.json does not define.
// aws CLI commands are not run; CHECK_AWS_CLI=1 also checks each
// `aws <service> <operation>` with `aws <service> <operation> help`.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const TEMPLATES = ['infra/shiphub.yml', 'infra/observability.yml', 'infra/cloudwatch/alarms.yml'];
export const RUNBOOK = 'docs/RUNBOOK.md';
export const PARTS = ['What it means', 'Who is hurt', 'When it is expected', 'Steps', 'Fixed when'];

/** Alarms in a CloudFormation template (text only, no YAML parser needed). */
export function alarmsIn(text, file = 'template') {
    const alarms = [];
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
        const m = lines[i].match(/^(\s+)AlarmName:\s*(\S+)\s*$/);
        if (!m) continue;
        const indent = m[1];
        let description = '';
        for (let j = i + 1; j < lines.length && (lines[j].startsWith(indent) || !lines[j].trim()); j++) {
            const d = lines[j].match(new RegExp(`^${indent}AlarmDescription:\\s*(.*)$`));
            if (!d) continue;
            if (/^[>|]-?$/.test(d[1])) {
                const body = [];
                for (let k = j + 1; k < lines.length && (lines[k].startsWith(`${indent}  `) || !lines[k].trim()); k++) body.push(lines[k].trim());
                description = body.join(' ').trim();
            } else {
                description = d[1].replace(/^['"]|['"]$/g, '');
            }
            break;
        }
        alarms.push({ name: m[2], description, file });
    }
    return alarms;
}

/** Alarm sections of the runbook: "### <name>" under "## Alarms", with their text. */
export function sectionsIn(markdown) {
    const sections = new Map();
    const start = markdown.search(/^## Alarms\b/m);
    if (start < 0) return sections;
    const rest = markdown.slice(start).split('\n').slice(1);
    let current = null;
    for (const line of rest) {
        if (/^## /.test(line)) break;
        const h = line.match(/^### (\S+)\s*$/);
        if (h) { current = h[1]; sections.set(current, ''); continue; }
        if (current) sections.set(current, `${sections.get(current)}${line}\n`);
    }
    return sections;
}

/** Commands named in markdown: code blocks and inline code that start like a command. */
export function commandsIn(markdown) {
    const commands = [];
    for (const block of markdown.matchAll(/```(?:sh|bash)?\n([\s\S]*?)```/g)) {
        for (const raw of block[1].split('\n')) {
            const line = raw.replace(/\s+#.*$/, '').trim();
            if (line) commands.push(line);
        }
    }
    for (const inline of markdown.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`\n]+)`/g)) commands.push(inline[1].trim());
    return commands.filter((c) => /^(\S+=\S+\s+)*(\.\/deploy\/scripts\/|deploy\/scripts\/|node deploy\/scripts\/|npm run |aws )/.test(c));
}

/** The subcommands a script accepts: the patterns of its main() case statement. */
export function subcommandsOf(scriptText) {
    const main = scriptText.slice(scriptText.search(/^main\(\)/m));
    const found = new Set();
    for (const m of main.matchAll(/^\s+([a-z][a-z|-]*)\)\s*;;/gm)) for (const s of m[1].split('|')) found.add(s);
    return found;
}

/** Problems with one command line, or [] when it exists. */
export function checkCommand(command, { exists, read, npmScripts, awsHelp }) {
    const words = command.replace(/^(\S+=\S+\s+)+/, '').split(/\s+/);
    if (words[0] === 'npm') {
        return npmScripts.has(words[2]) ? [] : [`npm script "${words[2]}" is not in package.json`];
    }
    if (words[0] === 'aws') {
        if (!awsHelp) return [];
        return awsHelp(words[1], words[2]) ? [] : [`"aws ${words[1]} ${words[2]}" is not an AWS CLI command`];
    }
    const file = (words[0] === 'node' ? words[1] : words[0]).replace(/^\.\//, '');
    if (!exists(file)) return [`${file} does not exist`];
    if (!file.endsWith('.sh')) return [];
    const subs = subcommandsOf(read(file));
    // teardown.sh takes only an optional --yes; scripts without a case accept anything.
    const sub = words[1];
    if (!subs.size || !sub || sub.startsWith('-')) return [];
    return subs.has(sub) ? [] : [`${file} has no subcommand "${sub}" (it accepts: ${[...subs].join(', ')})`];
}

export function check({ templates, runbook, ...env }) {
    const errors = [];
    const alarms = templates.flatMap(({ file, text }) => alarmsIn(text, file));
    const sections = sectionsIn(runbook);
    const ctx = env;
    for (const alarm of alarms) {
        if (!sections.has(alarm.name)) errors.push(`${alarm.file}: alarm ${alarm.name} has no section "### ${alarm.name}" in ${RUNBOOK}`);
        const m = alarm.description.match(/^Runbook: docs\/RUNBOOK\.md#([a-z0-9-]+)\. First: `([^`]+)`\./);
        if (!m) {
            errors.push(`${alarm.file}: ${alarm.name}'s description must start "Runbook: ${RUNBOOK}#${alarm.name}. First: \`<command>\`."`);
            continue;
        }
        if (m[1] !== alarm.name) errors.push(`${alarm.file}: ${alarm.name}'s description points to #${m[1]}, not #${alarm.name}`);
        for (const e of checkCommand(m[2], ctx)) errors.push(`${alarm.file}: ${alarm.name}'s first command: ${e}`);
    }
    const names = new Set(alarms.map((a) => a.name));
    for (const [name, text] of sections) {
        if (!names.has(name)) errors.push(`${RUNBOOK}: section "### ${name}" has no alarm in ${TEMPLATES.join(', ')}`);
        for (const part of PARTS) {
            if (!text.includes(`**${part}**`) && !text.includes(`**${part}:**`)) errors.push(`${RUNBOOK}: section ${name} has no "**${part}**" part`);
        }
    }
    for (const command of new Set(commandsIn(runbook))) {
        for (const e of checkCommand(command, ctx)) errors.push(`${RUNBOOK}: \`${command}\`: ${e}`);
    }
    return { errors, alarms, sections };
}

export function run(docs = [RUNBOOK, 'docs/RECIPES.md']) {
    const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
    const npmScripts = new Set(Object.keys(JSON.parse(read('package.json')).scripts));
    const awsHelp = process.env.CHECK_AWS_CLI === '1'
        ? (svc, op) => { try { execFileSync('aws', [svc, op, 'help'], { stdio: 'ignore', env: { ...process.env, PAGER: 'cat' } }); return true; } catch { return false; } }
        : null;
    const env = { exists, read, npmScripts, awsHelp };
    const result = check({ templates: TEMPLATES.map((file) => ({ file, text: read(file) })), runbook: read(RUNBOOK), ...env });
    // The other documents' commands must exist too (no alarm sections there).
    for (const doc of docs.slice(1).filter(exists)) {
        for (const command of new Set(commandsIn(read(doc)))) {
            for (const e of checkCommand(command, env)) result.errors.push(`${doc}: \`${command}\`: ${e}`);
        }
    }
    return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const { errors, alarms, sections } = run();
    for (const a of alarms) console.log(`  ${sections.has(a.name) ? '✔' : '✘'} ${a.name.padEnd(44)} ${RUNBOOK}#${a.name}`);
    if (errors.length) {
        for (const e of errors) console.error(`  ✘ ${e}`);
        console.error(`Runbook check failed: ${errors.length} problem(s).`);
        process.exit(1);
    }
    console.log(`Runbook check passed: ${alarms.length} alarms, ${sections.size} sections, every command exists.`);
}
