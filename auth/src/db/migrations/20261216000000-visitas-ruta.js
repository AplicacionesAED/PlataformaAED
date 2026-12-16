'use strict';

// 2026-12-16: las visitas guardan la ruta (sin ids, p. ej. /oliv/negocios/:id) ademas del modulo, y el modulo pasa a tener
// hasta tres niveles (oliv/negocios). Asi el uso por modulo distingue las subsecciones y se puede reagrupar despues. Las
// visitas anteriores quedan con un solo nivel y sin ruta.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('visitas', 'ruta', { type: Sequelize.STRING(200), allowNull: true });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn('visitas', 'ruta');
  },
};
