const express = require('express');
const multer = require('multer');
const { analyzeWorkbook } = require('../services/smartExcelEngine');
const { insertBatch, logImportacion, writeAuditLog } = require('../db');
const { uploadLimiter, validateSpreadsheetFile, getClientIp } = require('../middleware/security');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }
});

router.post('/', uploadLimiter, upload.single('archivo'), (req, res) => {
  try {
    validateSpreadsheetFile(req.file);

    const analysis = analyzeWorkbook(req.file.buffer, { destino: 'PRODUCCION', fillDown: true });

    let insertados = 0;
    if (analysis.validRows.length > 0) {
      insertados = insertBatch(analysis.validRows);
    }

    logImportacion({
      archivo: req.file.originalname,
      destino: 'PRODUCCION',
      hojas_procesadas: analysis.summary.hojasProcesadas.join(', '),
      fila_encabezado: analysis.headerRow,
      total_filas: analysis.summary.totalFilas,
      insertadas: insertados,
      actualizadas: 0,
      rechazadas: analysis.summary.rechazadas,
      advertencias: analysis.summary.advertencias
    });

    writeAuditLog({
      usuario: req.user.username,
      rol: req.user.rol,
      accion: 'IMPORT_COMMIT',
      detalle: `${req.file.originalname} → PRODUCCION (+${insertados} ins / ${analysis.summary.rechazadas} rech)`,
      ip: getClientIp(req)
    });

    return res.json({
      success: true,
      resumen: {
        totalFilas: analysis.summary.totalFilas,
        procesadas: insertados,
        rechazadas: analysis.summary.rechazadas
      },
      errores: analysis.invalidRows.map(r => ({
        fila: r.fila,
        datos: r.datosOriginales,
        errores: r.errores
      }))
    });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Error procesando la planilla de Excel.' });
  }
});

module.exports = router;
