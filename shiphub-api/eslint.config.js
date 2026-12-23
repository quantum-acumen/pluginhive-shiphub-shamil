import js from '@eslint/js';
import globals from 'globals';
import { readdirSync } from 'node:fs';

// Module boundaries (see ARCHITECTURE.md, "API code layout"):
// - core/ is infrastructure: it never imports a module or the composition code.
// - A module imports another module only through that module's index.js,
//   and never imports the composition code.
// - Composition code (entry files, graphql/, routes/, sockets/) imports a
//   module only through its index.js.
// Tests and scripts may reach into module internals.
const MODULES = readdirSync(new URL('./src/modules/', import.meta.url), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

const COMPOSITION = {
    regex: String.raw`^(\.\./)+((graphql|routes|sockets)/|(app|server|worker)\.js$)`,
    message: 'Composition code (app/server/worker, graphql/, routes/, sockets/) imports modules, not the other way round.',
};
const restrictImports = (...patterns) => ({ 'no-restricted-imports': ['error', { patterns }] });

const boundaries = [
    {
        files: ['src/core/**/*.js'],
        rules: restrictImports(
            { regex: String.raw`(^|/)modules/`, message: 'core/ must not depend on a module. Pass what it needs in from the composition code.' },
            COMPOSITION,
        ),
    },
    ...MODULES.map((name) => ({
        files: [`src/modules/${name}/**/*.js`],
        rules: restrictImports(
            {
                regex: String.raw`(^|/)(${MODULES.filter((other) => other !== name).join('|')})/(?!index\.js$)`,
                message: `Import another module only through its index.js (public API), not its internal files.`,
            },
            COMPOSITION,
        ),
    })),
    {
        files: ['src/*.js', 'src/graphql/**/*.js', 'src/routes/**/*.js', 'src/sockets/**/*.js'],
        rules: restrictImports({
            regex: String.raw`(^|/)modules/[^/]+/(?!index\.js$)`,
            message: 'Import a module only through its index.js (public API), not its internal files.',
        }),
    },
];

export default [
  { ignores: ['node_modules/**', 'coverage/**'] },
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs}'],
    languageOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        globals: globals.node,
    },
    rules: {
      'no-unused-vars': ['error', { 
        argsIgnorePattern: '^_', 
        caughtErrorsIgnorePattern: '^_',
        ignoreRestSiblings: true 
     }],
        'no-constant-condition': 'error',
        eqeqeq: ['error', 'always'],
    },
  },
  ...boundaries,
];
