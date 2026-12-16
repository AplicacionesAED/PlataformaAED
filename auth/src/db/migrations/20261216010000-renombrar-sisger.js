'use strict';

// En produccion la app quedo con el nombre "SISGER" (escrito a mano), que la migracion anterior no toca porque solo
// renombra "SIGER". Se deja en "Siger" como en el resto del portal. El slug no cambia.
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query("UPDATE apps SET nombre = 'Siger' WHERE slug = 'siger' AND nombre = 'SISGER'");
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query("UPDATE apps SET nombre = 'SISGER' WHERE slug = 'siger' AND nombre = 'Siger'");
  },
};
