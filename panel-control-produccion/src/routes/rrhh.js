const express = require('express');
const {
  listEmpleados,
  getEmpleadoById,
  getSectores,
  createEmpleado,
  updateEmpleado,
  deleteEmpleado,
  listAsistencia,
  upsertAsistenciaRow,
  deleteAsistencia,
  listNovedadesMedicas,
  createNovedadMedica,
  updateNovedadMedica,
  deleteNovedadMedica,
  listConceptos,
  createConcepto,
  updateConcepto,
  deleteConcepto,
  listNovedadesPago,
  createNovedadPago,
  deleteNovedadPago,
  getReglasRRHH,
  updateReglasRRHH,
  getAvailablePeriods,
  writeAuditLog
} = require('../db');
const { calcularPreLiquidacion, getResumenEjecutivo } = require('../services/payrollEngine');
const { generatePayrollExcel, generatePersonalExcel } = require('../services/excelExport');
const { requireRole, getClientIp } = require('../middleware/security');

const router = express.Router();

function redactEmpleadoForSupervisor(emp) {
  if (!emp) return emp;
  return {
    ...emp,
    valor_hora: null,
    sueldo_basico: null
  };
}

function redactResumenForSupervisor(resumen) {
  return {
    ...resumen,
    kpis: {
      ...resumen.kpis,
      masa_salarial_neta: null,
      costo_laboral_empresa: null
    },
    por_sector: (resumen.por_sector || []).map(s => ({
      ...s,
      bruto_remunerativo: null,
      neto_a_pagar: null,
      costo_total_empresa: null
    }))
  };
}

router.get('/resumen', (req, res) => {
  try {
    const { periodo, sector } = req.query;
    const periodos = getAvailablePeriods();
    const activePeriod = periodo || periodos[0] || new Date().toISOString().slice(0, 7);
    const resumen = getResumenEjecutivo({ periodo: activePeriod, sector });
    const payload = req.user.rol === 'SUPERVISOR' ? redactResumenForSupervisor(resumen) : resumen;
    res.json({
      ...payload,
      periodos_disponibles: periodos.length ? periodos : [activePeriod],
      sectores: getSectores()
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/sectores', (req, res) => {
  try {
    res.json(getSectores());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ==================== EMPLEADOS / LEGAJOS ==================== */

router.get('/empleados', (req, res) => {
  try {
    const rows = listEmpleados(req.query);
    res.json(req.user.rol === 'SUPERVISOR' ? rows.map(redactEmpleadoForSupervisor) : rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/empleados-exportar', requireRole('ADMIN', 'RRHH'), async (req, res) => {
  try {
    const empleados = listEmpleados(req.query);
    const buffer = await generatePersonalExcel(empleados);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'PERSONAL_EXPORT',
      detalle: `Exportación de padrón (${empleados.length} legajos)`,
      ip: getClientIp(req)
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="padron_personal_${stamp}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/empleados/:id', (req, res) => {
  try {
    const emp = getEmpleadoById(req.params.id);
    if (!emp) return res.status(404).json({ error: 'Empleado no encontrado.' });
    const periodo = req.query.periodo || getAvailablePeriods()[0] || new Date().toISOString().slice(0, 7);
    const asistencia = listAsistencia({ empleado_id: emp.id, periodo, limit: 100 });
    const medicas = listNovedadesMedicas({ empleado_id: emp.id });
    const isSupervisor = req.user.rol === 'SUPERVISOR';
    const novedadesPago = isSupervisor ? [] : listNovedadesPago({ empleado_id: emp.id, periodo });
    const liq = isSupervisor ? null : (calcularPreLiquidacion({ periodo, empleado_id: emp.id }).liquidaciones[0] || null);

    res.json({
      empleado: isSupervisor ? redactEmpleadoForSupervisor(emp) : emp,
      periodo,
      asistencia,
      medicas,
      novedades_pago: novedadesPago,
      pre_liquidacion: liq
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/empleados', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    if (!req.body.legajo || !req.body.apellido_nombre) {
      return res.status(400).json({ error: 'Legajo y Apellido y Nombre son obligatorios.' });
    }
    const created = createEmpleado(req.body);
    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'EMP_CREATE',
      detalle: `Legajo creado: ${created.legajo} — ${created.apellido_nombre}`,
      ip: getClientIp(req)
    });
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/empleados/:id', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    const updated = updateEmpleado(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Empleado no encontrado.' });
    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'EMP_UPDATE',
      detalle: `Legajo actualizado: ${updated.legajo} — ${updated.apellido_nombre}`,
      ip: getClientIp(req)
    });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/empleados/:id', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    const existing = getEmpleadoById(req.params.id);
    const ok = deleteEmpleado(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Empleado no encontrado.' });
    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'EMP_DELETE',
      detalle: `Legajo eliminado: ${existing ? existing.legajo : req.params.id}`,
      ip: getClientIp(req)
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ==================== ASISTENCIA Y TURNOS ==================== */

router.get('/asistencia', (req, res) => {
  try {
    res.json(listAsistencia(req.query));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/asistencia', (req, res) => {
  try {
    if (!req.body.empleado_id || !req.body.fecha) {
      return res.status(400).json({ error: 'Empleado y Fecha son obligatorios.' });
    }
    const result = upsertAsistenciaRow({ ...req.body, origen: 'MANUAL' });
    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'ASISTENCIA_UPSERT',
      detalle: `Empleado ID ${req.body.empleado_id} fecha ${req.body.fecha} (${req.body.estado_dia || 'PRESENTE'})`,
      ip: getClientIp(req)
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/asistencia/:id', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    const ok = deleteAsistencia(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Registro no encontrado.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ==================== NOVEDADES MÉDICAS, ART Y LICENCIAS ==================== */

router.get('/medicas', (req, res) => {
  try {
    res.json(listNovedadesMedicas(req.query));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/medicas', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    if (!req.body.empleado_id || !req.body.tipo || !req.body.fecha_inicio || !req.body.fecha_fin) {
      return res.status(400).json({ error: 'Empleado, tipo y rango de fechas son obligatorios.' });
    }
    const created = createNovedadMedica(req.body);
    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'MEDICA_CREATE',
      detalle: `Novedad ${created.tipo} para empleado ID ${created.empleado_id} (${created.fecha_inicio} a ${created.fecha_fin})`,
      ip: getClientIp(req)
    });
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/medicas/:id', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    const updated = updateNovedadMedica(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Novedad médica no encontrada.' });
    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'MEDICA_UPDATE',
      detalle: `Novedad #${updated.id} actualizada (estado: ${updated.estado}, cert: ${updated.certificado_entregado})`,
      ip: getClientIp(req)
    });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/medicas/:id', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    const ok = deleteNovedadMedica(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Novedad médica no encontrada.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ==================== CONCEPTOS, NOVEDADES DE PAGO Y REGLAS ==================== */

router.get('/conceptos', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    res.json(listConceptos());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/conceptos', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    if (!req.body.codigo || !req.body.nombre || !req.body.tipo || !req.body.forma_calculo) {
      return res.status(400).json({ error: 'Código, nombre, tipo y forma de cálculo son obligatorios.' });
    }
    const created = createConcepto(req.body);
    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'CONCEPTO_CREATE',
      detalle: `Concepto [${created.codigo}] ${created.nombre}`,
      ip: getClientIp(req)
    });
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/conceptos/:id', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    const updated = updateConcepto(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Concepto no encontrado.' });
    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'CONCEPTO_UPDATE',
      detalle: `Concepto [${updated.codigo}] ${updated.nombre} (activo=${updated.activo})`,
      ip: getClientIp(req)
    });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/conceptos/:id', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    const ok = deleteConcepto(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Concepto no encontrado.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/novedades-pago', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    res.json(listNovedadesPago(req.query));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/novedades-pago', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    if (!req.body.empleado_id || !req.body.periodo || !req.body.concepto_id) {
      return res.status(400).json({ error: 'Empleado, período y concepto son obligatorios.' });
    }
    const created = createNovedadPago(req.body);
    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'NOVEDAD_PAGO_CREATE',
      detalle: `Novedad pago empleado ID ${created.empleado_id} período ${created.periodo}`,
      ip: getClientIp(req)
    });
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/novedades-pago/:id', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    const ok = deleteNovedadPago(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Novedad de pago no encontrada.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reglas', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    res.json(getReglasRRHH());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/reglas', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    const updated = updateReglasRRHH(req.body || {});
    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'RULE_UPDATE',
      detalle: `Reglas RRHH actualizadas (${Object.keys(req.body || {}).join(', ')})`,
      ip: getClientIp(req)
    });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/* ==================== PRE-LIQUIDACIÓN Y EXPORTACIÓN ==================== */

router.get('/liquidacion', requireRole('ADMIN', 'RRHH'), (req, res) => {
  try {
    const periodos = getAvailablePeriods();
    const periodo = req.query.periodo || periodos[0] || new Date().toISOString().slice(0, 7);
    const data = calcularPreLiquidacion({
      periodo,
      sector: req.query.sector || '',
      empleado_id: req.query.empleado_id || null
    });
    res.json({
      ...data,
      periodos_disponibles: periodos.length ? periodos : [periodo]
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/liquidacion/exportar', requireRole('ADMIN', 'RRHH'), async (req, res) => {
  try {
    const periodos = getAvailablePeriods();
    const periodo = req.query.periodo || periodos[0] || new Date().toISOString().slice(0, 7);
    const sector = req.query.sector || '';
    const liq = calcularPreLiquidacion({ periodo, sector });
    const asistencia = listAsistencia({ periodo, sector: sector || undefined, limit: 5000 });
    const medicas = listNovedadesMedicas({ sector: sector || undefined });

    const buffer = await generatePayrollExcel(liq, asistencia, medicas);
    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'PAYROLL_EXPORT',
      detalle: `Exportación Pre-Liquidación período ${periodo}${sector ? ` (${sector})` : ''}`,
      ip: getClientIp(req)
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="pre_liquidacion_rrhh_${periodo}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
