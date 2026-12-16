const asyncHandler = require('../../utils/asyncHandler');
const { ok, created, noContent } = require('../../utils/ApiResponse');
const service = require('./acceso.service');
const { ctx } = require('../usuario/usuario.controller');

const { exigirApp } = require('../../middlewares/auth');
const ApiError = require('../../utils/ApiError');
const { esperar: esperarSincronizacion } = require('../appAdmin/sincronizacion');

const matriz = asyncHandler(async (req, res) => ok(res, await service.matriz(req.alcance)));
// Solo estos campos: `gestionadoPor` lo pone unicamente la API de servicio de una app, nunca el panel.
const conceder = asyncHandler(async (req, res) => {
  const { appId, usuarioId, equipoId } = req.body;
  exigirApp(req.alcance, appId);
  if (req.alcance && equipoId != null) throw new ApiError(403, 'Dar una aplicación a un equipo solo lo hace un administrador del portal');
  return created(res, await service.conceder({ appId, usuarioId, equipoId }, ctx(req)));
});
// Responde cuando la app ya desactivo la cuenta, para que el listado de la app recargado ya no la muestre.
const revocar = asyncHandler(async (req, res) => {
  await service.revocar(req.params.id, ctx(req), req.alcance);
  await esperarSincronizacion();
  return noContent(res);
});

module.exports = { matriz, conceder, revocar };
