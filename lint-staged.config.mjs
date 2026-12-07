/**
 * Antes de cada commit: solo sobre los archivos en stage.
 * Usamos `pnpm exec` porque en Windows el atajo de node_modules/.bin falla
 * cuando lint-staged lo invoca directo.
 */
const config = {
  "*.{ts,tsx,js,mjs,cjs}": [
    "pnpm exec eslint --fix --max-warnings=0",
    "pnpm exec prettier --write",
  ],
  "*.{json,md,css,yml,yaml}": ["pnpm exec prettier --write"],
};

export default config;
