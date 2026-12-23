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
  getAvailablePeriods
} = require('../db');
const { calcularPreLiquidacion, getResumenEjecutivo } = require('../services/payrollEngine');
const { generatePayrollExcel, generatePersonalExcel } = require('../services/excelExport');

const router = express.Router();

router.get('/resumen', (req, res) => {
  try {
    const { periodo, sector } = req.query;
    const periodos = getAvailablePeriods();
    const activePeriod = periodo || periodos[0] || new Date().toISOString().slice(0, 7);
    const resumen = getResumenEjecutivo({ periodo: activePeriod, sector });
    res.json({
      ...resumen,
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
    res.json(listEmpleados(req.query));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/empleados-exportar', async (req, res) => {
  try {
    const empleados = listEmpleados(req.query);
    const buffer = await generatePersonalExcel(empleados);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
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
    const novedadesPago = listNovedadesPago({ empleado_id: emp.id, periodo });
    const liq = calcularPreLiquidacion({ periodo, empleado_id: emp.id });
    res.json({
      empleado: emp,
      periodo,
      asistencia,
      medicas,
      novedades_pago: novedadesPago,
      pre_liquidacion: liq.liquidaciones[0] || null
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/empleados', (req, res) => {
  try {
    if (!req.body.legajo || !req.body.apellido_nombre) {
      return res.status(400).json({ error: 'Legajo y Apellido y Nombre son obligatorios.' });
    }
    const created = createEmpleado(req.body);
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/empleados/:id', (req, res) => {
  try {
    const updated = updateEmpleado(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Empleado no encontrado.' });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/empleados/:id', (req, res) => {
  try {
    const ok = deleteEmpleado(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Empleado no encontrado.' });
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
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/asistencia/:id', (req, res) => {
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

router.post('/medicas', (req, res) => {
  try {
    if (!req.body.empleado_id || !req.body.tipo || !req.body.fecha_inicio || !req.body.fecha_fin) {
      return res.status(400).json({ error: 'Empleado, tipo y rango de fechas son obligatorios.' });
    }
    const created = createNovedadMedica(req.body);
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/medicas/:id', (req, res) => {
  try {
    const updated = updateNovedadMedica(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Novedad médica no encontrada.' });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/medicas/:id', (req, res) => {
  try {
    const ok = deleteNovedadMedica(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Novedad médica no encontrada.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ==================== CONCEPTOS, NOVEDADES DE PAGO Y REGLAS ==================== */

router.get('/conceptos', (req, res) => {
  try {
    res.json(listConceptos());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/conceptos', (req, res) => {
  try {
    if (!req.body.codigo || !req.body.nombre || !req.body.tipo || !req.body.forma_calculo) {
      return res.status(400).json({ error: 'Código, nombre, tipo y forma de cálculo son obligatorios.' });
    }
    res.status(201).json(createConcepto(req.body));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/conceptos/:id', (req, res) => {
  try {
    const updated = updateConcepto(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Concepto no encontrado.' });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/conceptos/:id', (req, res) => {
  try {
    const ok = deleteConcepto(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Concepto no encontrado.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/novedades-pago', (req, res) => {
  try {
    res.json(listNovedadesPago(req.query));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/novedades-pago', (req, res) => {
  try {
    if (!req.body.empleado_id || !req.body.periodo || !req.body.concepto_id) {
      return res.status(400).json({ error: 'Empleado, período y concepto son obligatorios.' });
    }
    res.status(201).json(createNovedadPago(req.body));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/novedades-pago/:id', (req, res) => {
  try {
    const ok = deleteNovedadPago(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Novedad de pago no encontrada.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/reglas', (req, res) => {
  try {
    res.json(getReglasRRHH());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/reglas', (req, res) => {
  try {
    res.json(updateReglasRRHH(req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/* ==================== PRE-LIQUIDACIÓN Y EXPORTACIÓN ==================== */

router.get('/liquidacion', (req, res) => {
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

router.get('/liquidacion/exportar', async (req, res) => {
  try {
    const periodos = getAvailablePeriods();
    const periodo = req.query.periodo || periodos[0] || new Date().toISOString().slice(0, 7);
    const sector = req.query.sector || '';
    const liq = calcularPreLiquidacion({ periodo, sector });
    const asistencia = listAsistencia({ periodo, sector: sector || undefined, limit: 5000 });
    const medicas = listNovedadesMedicas({ sector: sector || undefined });

    const buffer = await generatePayrollExcel(liq, asistencia, medicas);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="pre_liquidacion_rrhh_${periodo}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
