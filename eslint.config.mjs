import tseslint from 'typescript-eslint';
export default tseslint.config({ignores:['frontend/dist/**','node_modules/**']},...tseslint.configs.recommended,{files:['frontend/src/**/*.{ts,tsx}'],rules:{'@typescript-eslint/no-explicit-any':'error'}});
