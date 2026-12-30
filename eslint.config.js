import { configs, plugins } from 'eslint-config-airbnb-extended';
import svelte from 'eslint-plugin-svelte';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const withTypes = ['**/*.ts', '**/*.svelte'];

/** The Airbnb package only knows .js and .ts files. The scripts in .svelte files are TypeScript. */
const forSvelteToo = (block) => (block.files?.includes('**/*.ts')
  ? { ...block, files: [...block.files, '**/*.svelte'] }
  : block);

export default defineConfig(
  globalIgnores([
    '.chunkhound/',
    '.superpowers/',
    '**/fixtures/',
    'data/raw/',
    'web/.svelte-kit/',
    'web/build/',
    'web/playwright-report/',
    'web/test-results/',
  ]),

  // The Airbnb style guide.
  [
    plugins.stylistic,
    plugins.importX,
    plugins.typescriptEslint,
    plugins.node,
    ...configs.base.all,
  ].map(forSvelteToo),
  {
    files: ['**/*.js', '**/*.mjs', ...withTypes],
    rules: {
      // Airbnb's own options, which the package leaves out: long texts and addresses stay whole.
      '@stylistic/max-len': ['error', {
        code: 100,
        tabWidth: 2,
        ignoreUrls: true,
        ignoreRegExpLiterals: true,
        ignoreStrings: true,
        ignoreTemplateLiterals: true,
      }],
      // Also Airbnb's own options. The package's extra one wants "." where we need "./index.ts".
      'import-x/no-useless-path-segments': ['error', { commonjs: true }],

      // Airbnb's rules for Node. Their successors are in eslint-plugin-n.
      'n/global-require': 'error',
      'n/no-new-require': 'error',
      'n/no-path-concat': 'error',
      'n/no-deprecated-api': 'error',
    },
  },
  {
    files: withTypes,
    rules: {
      // The same rule under two names: the first one is deprecated.
      '@typescript-eslint/no-loop-func': 'off',
      'no-loop-func': 'error',

      // The package leaves this one to TypeScript, but there it is only a hint in the editor.
      'no-unreachable': 'error',

      // Airbnb leaves extensions out, but Node and the "imports" in package.json need them.
      'import-x/extensions': ['error', 'always', { ignorePackages: true }],
    },
  },

  // Svelte's own rules.
  svelte.configs.recommended,
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
  },
  {
    files: ['**/*.svelte'],
    rules: {
      // These two know Svelte's syntax: markup, and values that only Svelte changes.
      '@stylistic/indent': 'off',
      'svelte/indent': ['error', { indent: 2 }],
      'prefer-const': 'off',
      'svelte/prefer-const': ['error', { destructuring: 'any', ignoreReadBeforeAssign: true }],

      // Svelte's rules switch this off for `list = list`, which runes have made useless.
      'no-self-assign': ['error', { props: true }],

      // Our links come from functions in links.ts, where this rule can't look. The site has no
      // base path, which is what resolve() is for.
      'svelte/no-navigation-without-resolve': 'off',
    },
  },

  // No deprecated features.
  {
    files: ['**/*.js', '**/*.mjs', ...withTypes],
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['*.js', 'engine/*.mjs'] },
        extraFileExtensions: ['.svelte'],
      },
    },
    rules: { '@typescript-eslint/no-deprecated': 'error' },
  },

  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['data/test/**', 'web/**'],
    rules: {
      // $app/... only exists inside SvelteKit. svelte-check finds a wrong name.
      'import-x/no-unresolved': ['error', { commonjs: true, caseSensitive: true, ignore: ['^\\$app/'] }],
      'import-x/extensions': ['error', 'always', {
        ignorePackages: true,
        pathGroupOverrides: [{ pattern: '$app/**', action: 'ignore' }],
      }],
      // Vite puts every package inside the build, so web/package.json only has devDependencies.
      'import-x/no-extraneous-dependencies': ['error', { devDependencies: true }],
    },
  },
  {
    files: ['web/src/**'],
    rules: {
      // Problems are reported there: on the server that is its log.
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['web/src/routes/**/+page.server.ts'],
    rules: {
      // SvelteKit's way to pass something on to hooks.server.ts is to change `locals`. Airbnb
      // allows the same for the request objects of Express and Koa.
      'no-param-reassign': ['error', { props: true, ignorePropertyModificationsFor: ['locals'] }],
    },
  },
  {
    // SvelteKit looks for these exports by name.
    files: ['web/src/routes/**/+*.ts', 'web/src/hooks.server.ts'],
    rules: { 'import-x/prefer-default-export': 'off' },
  },
);
