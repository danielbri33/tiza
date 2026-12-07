-- Se ejecuta solo la primera vez que se crea el volumen.
-- btree_gist permite combinar "=" con rangos en restricciones EXCLUDE
-- (ej.: un profe no puede tener dos clases que se solapan).
CREATE EXTENSION IF NOT EXISTS btree_gist;
