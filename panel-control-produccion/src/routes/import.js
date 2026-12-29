const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { analyzeWorkbook } = require('../services/smartExcelEngine');
const {
  insertBatch,
  insertAsistenciaBatch,
  upsertEmpleadosBatch,
  createNovedadPago,
  listConceptos,
  createConcepto,
  listPerfilesMapeo,
  savePerfilMapeo,
  deletePerfilMapeo,
  logImportacion,
  listHistorialImportaciones,
  runInTransaction,
  writeAuditLog
} = require('../db');
const { uploadLimiter, validateSpreadsheetFile, getClientIp } = require('../middleware/security');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }
});

const sessionStore = new Map();
const MAX_SESSIONS = 15;
const SESSION_TTL_MS = 20 * 60 * 1000;

function pruneSessions() {
  const now = Date.now();
  for (const [k, v] of sessionStore.entries()) {
    if (now - v.createdAt > SESSION_TTL_MS) sessionStore.delete(k);
  }
  while (sessionStore.size >= MAX_SESSIONS) {
    const oldestKey = sessionStore.keys().next().value;
    sessionStore.delete(oldestKey);
  }
}

function storeSession(filename, buffer, ownerId) {
  pruneSessions();
  const token = crypto.randomBytes(16).toString('hex');
  sessionStore.set(token, { filename, buffer, ownerId, createdAt: Date.now() });
  return token;
}

function getOwnedSession(token, userId) {
  const sess = sessionStore.get(token);
  if (!sess) return null;
  if (sess.ownerId !== userId) return null;
  return sess;
}

const SAMPLE_FILES = {
  rrhh_desordenado: {
    path: path.join(__dirname, '..', '..', 'data', 'parte_rrhh_desordenado.xlsx'),
    filename: 'parte_rrhh_desordenado.xlsx',
    defaultOptions: { destino: 'RRHH_ASISTENCIA', fillDown: true, consolidateAllSheets: true }
  },
  rrhh_personal: {
    path: path.join(__dirname, '..', '..', 'data', 'padron_personal_ejemplo.xlsx'),
    filename: 'padron_personal_ejemplo.xlsx',
    defaultOptions: { destino: 'RRHH_PERSONAL', fillDown: false, consolidateAllSheets: false }
  },
  produccion_errores: {
    path: path.join(__dirname, '..', '..', 'data', 'muestra_con_errores.xlsx'),
    filename: 'muestra_con_errores.xlsx',
    defaultOptions: { destino: 'PRODUCCION', fillDown: false, consolidateAllSheets: false }
  }
};

router.post('/analyze', uploadLimiter, upload.single('archivo'), (req, res) => {
  try {
    validateSpreadsheetFile(req.file);
    const token = storeSession(req.file.originalname, req.file.buffer, req.user.id);
    const options = {};
    if (req.body.destino) options.destino = req.body.destino;
    if (req.body.fillDown === 'true') options.fillDown = true;
    if (req.body.consolidateAllSheets === 'true') options.consolidateAllSheets = true;

    const analysis = analyzeWorkbook(req.file.buffer, options);
    res.json({ token, filename: req.file.originalname, ...analysis });
  } catch (err) {
    res.status(400).json({ error: err.message || 'No se pudo analizar la planilla.' });
  }
});

router.post('/load-sample/:sampleId', (req, res) => {
  try {
    const sample = SAMPLE_FILES[req.params.sampleId];
    if (!sample || !fs.existsSync(sample.path)) {
      return res.status(404).json({ error: 'Planilla de ejemplo no disponible.' });
    }
    const buffer = fs.readFileSync(sample.path);
    const token = storeSession(sample.filename, buffer, req.user.id);
    const analysis = analyzeWorkbook(buffer, sample.defaultOptions);
    res.json({
      token,
      filename: sample.filename,
      appliedDefaults: sample.defaultOptions,
      ...analysis
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/sample-file/:sampleId', (req, res) => {
  const sample = SAMPLE_FILES[req.params.sampleId];
  if (!sample || !fs.existsSync(sample.path)) {
    return res.status(404).json({ error: 'Archivo de ejemplo no encontrado.' });
  }
  res.download(sample.path, sample.filename);
});

router.post('/reanalyze', (req, res) => {
  try {
    const { token, ...options } = req.body || {};
    const sess = getOwnedSession(token, req.user.id);
    if (!sess) {
      return res.status(404).json({ error: 'La sesión del archivo expiró. Volvé a seleccionar la planilla.' });
    }
    sess.createdAt = Date.now();
    const analysis = analyzeWorkbook(sess.buffer, options);
    res.json({ token, filename: sess.filename, ...analysis });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/commit', (req, res) => {
  try {
    const { token, saveProfileName, ...options } = req.body || {};
    const sess = getOwnedSession(token, req.user.id);
    if (!sess) {
      return res.status(404).json({ error: 'La sesión del archivo expiró. Volvé a subir la planilla.' });
    }

    const analysis = analyzeWorkbook(sess.buffer, options);

    if (['RRHH_PERSONAL', 'RRHH_NOVEDADES'].includes(analysis.destino) && !['ADMIN', 'RRHH'].includes(req.user.rol)) {
      writeAuditLog({
        usuario: req.user.username,
        rol: req.user.rol,
        accion: 'ACCESS_DENIED',
        detalle: `Intento no autorizado de importar ${analysis.destino} (${sess.filename})`,
        ip: getClientIp(req)
      });
      return res.status(403).json({
        error: 'Tu rol solo permite importar partes de Asistencia o Producción.'
      });
    }

    let result = { insertadas: 0, actualizadas: 0, omitidas: 0, empleadosCreados: 0 };

    if (analysis.validRows.length > 0) {
      if (analysis.destino === 'RRHH_ASISTENCIA') {
        result = insertAsistenciaBatch(analysis.validRows, {
          duplicatePolicy: options.duplicatePolicy || 'overwrite',
          autoCreateEmployees: options.autoCreateEmployees !== false,
          archivoOrigen: sess.filename
        });
      } else if (analysis.destino === 'RRHH_PERSONAL') {
        result = upsertEmpleadosBatch(
          analysis.validRows,
          options.duplicatePolicy === 'skip' ? 'skip' : 'upsert'
        );
      } else if (analysis.destino === 'RRHH_NOVEDADES') {
        const conceptos = listConceptos();
        runInTransaction(() => {
          for (const r of analysis.validRows) {
            let concept = conceptos.find(
              c => c.codigo.toLowerCase() === r.concepto_codigo.toLowerCase() ||
                   c.nombre.toLowerCase().includes(r.concepto_codigo.toLowerCase())
            );
            if (!concept) {
              const code = `C${Math.floor(400 + Math.random() * 500)}`;
              concept = createConcepto({
                codigo: code,
                nombre: r.concepto_codigo,
                tipo: 'HABER_NO_REMUNERATIVO',
                forma_calculo: 'MANUAL',
                valor: 0,
                aplica_condicion: 'MANUAL',
                descripcion: 'Concepto creado automáticamente desde importación Excel'
              });
              conceptos.push(concept);
            }
            createNovedadPago({
              empleado_id: r.empleado_id,
              periodo: r.periodo,
              concepto_id: concept.id,
              cantidad: r.cantidad,
              monto_manual: r.monto_manual,
              observaciones: r.observaciones || `Importado de ${sess.filename}`
            });
            result.insertadas++;
          }
        });
      } else if (analysis.destino === 'PRODUCCION') {
        result.insertadas = insertBatch(analysis.validRows);
      }
    }

    if (saveProfileName && String(saveProfileName).trim()) {
      savePerfilMapeo(saveProfileName, analysis.destino, {
        mapping: analysis.mapping,
        fillDown: Boolean(options.fillDown),
        consolidateAllSheets: Boolean(options.consolidateAllSheets)
      });
    }

    logImportacion({
      archivo: sess.filename,
      destino: analysis.destino,
      hojas_procesadas: analysis.summary.hojasProcesadas.join(', '),
      fila_encabezado: analysis.headerRow,
      total_filas: analysis.summary.totalFilas,
      insertadas: result.insertadas,
      actualizadas: result.actualizadas || 0,
      rechazadas: analysis.summary.rechazadas,
      advertencias: analysis.summary.advertencias
    });

    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'IMPORT_COMMIT',
      detalle: `${sess.filename} → ${analysis.destino} (+${result.insertadas} ins / ${result.actualizadas || 0} act / ${analysis.summary.rechazadas} rech)`,
      ip: getClientIp(req)
    });

    sessionStore.delete(token);

    res.json({
      success: true,
      destino: analysis.destino,
      archivo: sess.filename,
      resumen: {
        ...analysis.summary,
        ...result
      }
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/perfiles', (req, res) => {
  try {
    res.json(listPerfilesMapeo(req.query.destino));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/perfiles', (req, res) => {
  try {
    if (!req.body.nombre || !req.body.destino || !req.body.config) {
      return res.status(400).json({ error: 'Nombre, destino y configuración son obligatorios.' });
    }
    res.status(201).json(savePerfilMapeo(req.body.nombre, req.body.destino, req.body.config));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/perfiles/:id', (req, res) => {
  try {
    const ok = deletePerfilMapeo(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Perfil no encontrado.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/historial', (req, res) => {
  try {
    res.json(listHistorialImportaciones(req.query.limit || 25));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
