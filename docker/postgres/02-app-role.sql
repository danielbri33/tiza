-- Usuario con el que se conecta la app (DATABASE_URL). No es dueño de las
-- tablas ni superusuario, así que Row-Level Security sí lo restringe.
-- Sus permisos (GRANT) los da la migración `app_role_and_rls`.
-- Contraseña solo para desarrollo local.
CREATE ROLE tiza_app LOGIN PASSWORD 'tiza_app';
