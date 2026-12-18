const asyncHandler = require('../../utils/asyncHandler');
const { ok, created, noContent } = require('../../utils/ApiResponse');
const service = require('./usuario.service');
const uso = require('../uso/uso.service');

const ctx = (req) => ({ actorId: req.usuario.id, actorEmail: req.usuario.email, ip: req.ip });

const { exigirApp } = require('../../middlewares/auth');

// listar, actividad, uso y uso por modulo los usa tambien la administracion delegada (req.alcance: sus apps).
const listar = asyncHandler(async (req, res) => ok(res, await service.listar(req.alcance)));
const actividad = asyncHandler(async (req, res) => ok(res, await service.actividad(req.alcance)));
const usoApps = asyncHandler(async (req, res) => ok(res, await uso.resumen(new Date(), req.alcance)));
// ?dias=7|30|90 (por defecto 30).
const usoPorModulo = asyncHandler(async (req, res) => {
  exigirApp(req.alcance, req.params.appId);
  const dias = [7, 30, 90].includes(Number(req.query.dias)) ? Number(req.query.dias) : 30;
  return ok(res, await uso.modulos(Number(req.params.appId), { dias }));
});
const visitas = asyncHandler(async (req, res) => ok(res, await uso.visitas(Number(req.params.id))));
const crear = asyncHandler(async (req, res) => created(res, await service.crear(req.body, ctx(req))));
const actualizar = asyncHandler(async (req, res) => ok(res, await service.actualizar(req.params.id, req.body, ctx(req))));
const resetearPassword = asyncHandler(async (req, res) => ok(res, await service.resetearPassword(req.params.id, ctx(req))));
const eliminar = asyncHandler(async (req, res) => {
  await service.eliminar(req.params.id, ctx(req));
  return noContent(res);
});

module.exports = { listar, actividad, usoApps, usoPorModulo, visitas, crear, actualizar, resetearPassword, eliminar, ctx };
