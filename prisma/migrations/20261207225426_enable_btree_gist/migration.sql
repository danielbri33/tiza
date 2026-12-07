-- btree_gist permite restricciones EXCLUDE que combinan "=" con rangos de tiempo
-- (Fase 1: un profe no puede tener dos clases que se solapan).
CREATE EXTENSION IF NOT EXISTS btree_gist;
