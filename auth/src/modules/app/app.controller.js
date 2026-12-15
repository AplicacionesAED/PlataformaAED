const asyncHandler = require('../../utils/asyncHandler');
const { ok, noContent } = require('../../utils/ApiResponse');
const service = require('./app.service');
const { ctx } = require('../usuario/usuario.controller');

const listar = asyncHandler(async (req, res) => ok(res, await service.listar()));
const actualizar = asyncHandler(async (req, res) => ok(res, await service.actualizar(req.params.id, req.body, ctx(req))));

const agregarAdministrador = asyncHandler(async (req, res) => {
  await service.agregarAdministrador(req.params.id, req.body.usuarioId, ctx(req));
  return noContent(res);
});
const quitarAdministrador = asyncHandler(async (req, res) => {
  await service.quitarAdministrador(req.params.id, Number(req.params.usuarioId), ctx(req));
  return noContent(res);
});

module.exports = { listar, actualizar, agregarAdministrador, quitarAdministrador };
