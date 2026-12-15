// Quien administra cada app (administracion delegada): lo elige un administrador del portal. Ver middlewares/auth.js#requireAdminDeApps.
const { DataTypes } = require('sequelize');
const sequelize = require('../../config/db');

const AppAdministrador = sequelize.define(
  'AppAdministrador',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    app_id: { type: DataTypes.INTEGER, allowNull: false },
    usuario_id: { type: DataTypes.INTEGER, allowNull: false },
  },
  { tableName: 'app_administradores', underscored: true, createdAt: 'creado_en', updatedAt: false }
);

module.exports = AppAdministrador;
