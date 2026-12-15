'use strict';

// 2026-12-15: actividad mas precisa. El latido (gateway/public/actividad.js) ahora manda los SEGUNDOS que la persona estuvo
// usando la pagina, avisa al salir y dice en que visita va:
//   - uso_apps cuenta segundos (antes minutos fijos de 2 por latido); lo ya registrado se pasa a segundos.
//   - usuarios.ultima_salida: cuando cerro, oculto o dejo de usar la pagina; apaga el "En linea" al instante.
//   - visitas: una fila por visita a una app y modulo (/cartera/negocios -> Cartera, "negocios"), con entrada, salida y
//     segundos de uso. app_id NULL = el portal.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('uso_apps', 'segundos', { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 });
    await queryInterface.sequelize.query('UPDATE uso_apps SET segundos = minutos * 60');
    await queryInterface.removeColumn('uso_apps', 'minutos');

    await queryInterface.addColumn('usuarios', 'ultima_salida', { type: Sequelize.DATE, allowNull: true });

    await queryInterface.createTable('visitas', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      usuario_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'usuarios', key: 'id' }, onDelete: 'CASCADE' },
      // Identificador que genera el navegador para cada visita (una pestaña en un modulo, hasta que sale).
      clave: { type: Sequelize.STRING(40), allowNull: false },
      app_id: { type: Sequelize.INTEGER, allowNull: true, references: { model: 'apps', key: 'id' }, onDelete: 'CASCADE' },
      modulo: { type: Sequelize.STRING(60), allowNull: true },
      inicio: { type: Sequelize.DATE, allowNull: false },
      fin: { type: Sequelize.DATE, allowNull: false },
      segundos: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
    });
    await queryInterface.addIndex('visitas', ['usuario_id', 'clave'], { unique: true, name: 'visitas_usuario_clave' });
    await queryInterface.addIndex('visitas', ['usuario_id', 'inicio'], { name: 'visitas_usuario_inicio' });
    await queryInterface.addIndex('visitas', ['inicio'], { name: 'visitas_inicio' });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.dropTable('visitas');
    await queryInterface.removeColumn('usuarios', 'ultima_salida');
    await queryInterface.addColumn('uso_apps', 'minutos', { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 });
    await queryInterface.sequelize.query('UPDATE uso_apps SET minutos = ROUND(segundos / 60.0)');
    await queryInterface.removeColumn('uso_apps', 'segundos');
  },
};
