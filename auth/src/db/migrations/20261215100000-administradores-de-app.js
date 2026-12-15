'use strict';

// 2026-12-15: administradores por app. Un administrador del portal elige quien administra cada app; esa persona entra a una
// administracion reducida a sus apps: da y quita acceso directo, asigna roles existentes y ve el uso y la actividad de su app.
// No crea personas, no maneja equipos, no edita roles ni da o quita roles de administrador (ver middlewares/auth.js).
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('app_administradores', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true },
      app_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'apps', key: 'id' }, onDelete: 'CASCADE' },
      usuario_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'usuarios', key: 'id' }, onDelete: 'CASCADE' },
      creado_en: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
    });
    await queryInterface.addIndex('app_administradores', ['app_id', 'usuario_id'], { unique: true, name: 'app_administradores_app_usuario' });
    await queryInterface.addIndex('app_administradores', ['usuario_id'], { name: 'app_administradores_usuario' });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('app_administradores');
  },
};
