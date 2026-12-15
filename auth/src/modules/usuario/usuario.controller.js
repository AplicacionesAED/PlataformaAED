const asyncHandler = require('../../utils/asyncHandler');
const { ok, created } = require('../../utils/ApiResponse');
const service = require('./usuario.service');
const uso = require('../uso/uso.service');

const ctx = (req) => ({ actorId: req.usuario.id, actorEmail: req.usuario.email, ip: req.ip });

const listar = asyncHandler(async (req, res) => ok(res, await service.listar()));
const actividad = asyncHandler(async (req, res) => ok(res, await service.actividad()));
const usoApps = asyncHandler(async (req, res) => ok(res, await uso.resumen()));
// ?dias=7|30|90 (por defecto 30).
const usoPorModulo = asyncHandler(async (req, res) => {
  const dias = [7, 30, 90].includes(Number(req.query.dias)) ? Number(req.query.dias) : 30;
  return ok(res, await uso.modulos(Number(req.params.appId), { dias }));
});
const visitas = asyncHandler(async (req, res) => ok(res, await uso.visitas(Number(req.params.id))));
const crear = asyncHandler(async (req, res) => created(res, await service.crear(req.body, ctx(req))));
const actualizar = asyncHandler(async (req, res) => ok(res, await service.actualizar(req.params.id, req.body, ctx(req))));
const resetearPassword = asyncHandler(async (req, res) => ok(res, await service.resetearPassword(req.params.id, ctx(req))));

module.exports = { listar, actividad, usoApps, usoPorModulo, visitas, crear, actualizar, resetearPassword, ctx };
