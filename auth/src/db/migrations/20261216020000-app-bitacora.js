'use strict';

// 2026-12-16: Bitacora de Obra entra al catalogo del portal (slug = ruta detras del gateway, /bitacora/) para su migracion al
// login global. Idempotente; el down solo la borra si nadie tiene acceso a ella.
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query("INSERT INTO apps (slug, nombre) VALUES ('bitacora', 'Bitácora de Obra') ON CONFLICT (slug) DO NOTHING");
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query("DELETE FROM apps WHERE slug = 'bitacora' AND NOT EXISTS (SELECT 1 FROM accesos a WHERE a.app_id = apps.id)");
  },
};
