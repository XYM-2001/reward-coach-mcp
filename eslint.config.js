import firebaseSecurityRules from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**', 'node_modules/**', 'client/**', 'src/**', 'tests/**'],
  },
  {
    files: ['firestore.rules'],
    ...firebaseSecurityRules.configs['flat/recommended'],
  },
];
