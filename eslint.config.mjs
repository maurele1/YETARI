// Shared flat ESLint config for the whole monorepo.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/.expo/**',
      '**/next-env.d.ts',
      '**/expo-env.d.ts',
      '**/src/generated/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      // §2B: no hard-coded colours in screens — colours come from @yetari/ui tokens.
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Literal[value=/^#(?:[0-9a-fA-F]{3}){1,2}$/]',
          message: 'Hard-coded colour. Use tokens from @yetari/ui (CLAUDE.md §2B).',
        },
      ],
    },
  },
  {
    // Token sources are the only place colours are defined; tests may use raw values.
    files: ['**/ui/src/tokens/**', 'src/tokens/**', '**/test/**'],
    rules: { 'no-restricted-syntax': 'off' },
  },
);
