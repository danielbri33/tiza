/** Mensajes de commit con Conventional Commits (feat:, fix:, test:, chore:...). */
const config = {
  extends: ["@commitlint/config-conventional"],
  rules: {
    // Permitimos el asunto en minúscula/español sin restricciones de mayúsculas.
    "subject-case": [0],
  },
};

export default config;
