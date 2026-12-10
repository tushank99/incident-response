module.exports = {
  root: true,
  parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            group: ['**/backend/**', '**/frontend/**', '../backend/*', '../frontend/*'],
            message: 'QA oracles, monitors, and fuzzer must be structurally independent of backend/ and frontend/.',
          },
        ],
      },
    ],
  },
};
