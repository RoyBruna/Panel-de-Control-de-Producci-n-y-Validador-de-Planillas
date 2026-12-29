const ExcelJS = require('exceljs');

const THEME = {
  navy: 'FF0F172A',
  slate: 'FF1E293B',
  slateSoft: 'FFF1F5F9',
  zebra: 'FFF8FAFC',
  border: 'FFCBD5E1',
  redBg: 'FFFEF2F2',
  redText: 'FF991B1B',
  amberBg: 'FFFFFBEB',
  amberText: 'FF92400E',
  greenBg: 'FFECFDF5',
  greenText: 'FF065F46',
  white: 'FFFFFFFF'
};

const THIN_BORDER = {
  top: { style: 'thin', color: { argb: THEME.border } },
  left: { style: 'thin', color: { argb: THEME.border } },
  bottom: { style: 'thin', color: { argb: THEME.border } },
  right: { style: 'thin', color: { argb: THEME.border } }
};

// Mitiga Excel Formula Injection (CSV/XLSX Injection) prefijando valores de texto que inician con =, +, -, @, TAB o CR
function safeCell(val) {
  if (typeof val !== 'string') return val;
  if (/^[=+\-@\t\r]/.test(val)) return `'${val}`;
  return val;
}

function styleHeaderRow(row, fillArgb = THEME.navy) {
  row.height = 24;
  row.eachCell(cell => {
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: THEME.white } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;
  });
}

function styleTitleBanner(ws, title, subtitle, maxCol = 6) {
  ws.mergeCells(1, 1, 1, maxCol);
  const c1 = ws.getCell(1, 1);
  c1.value = title;
  c1.font = { name: 'Calibri', size: 14, bold: true, color: { argb: THEME.white } };
  c1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.navy } };
  c1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 28;

  ws.mergeCells(2, 1, 2, maxCol);
  const c2 = ws.getCell(2, 1);
  c2.value = subtitle;
  c2.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF475569' } };
  c2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.slateSoft } };
  c2.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 20;
}

function autoFitColumns(ws, minWidth = 10, maxWidth = 42) {
  ws.columns.forEach(col => {
    let maxLen = minWidth;
    col.eachCell({ includeEmpty: false }, cell => {
      if (cell.row <= 2) return;
      const val = cell.value;
      const str = val === null || val === undefined ? '' : String(val.richText ? val.richText.map(t => t.text).join('') : val);
      maxLen = Math.max(maxLen, Math.min(str.length + 3, maxWidth));
    });
    col.width = Math.max(col.width || 0, maxLen);
  });
}

// Reporte corporativo de Producción (Resumen + Detalle)
async function generateExcelReport(metricas, detalle, filtros = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SGP & RRHH';
  wb.created = new Date();

  const wsRes = wb.addWorksheet('Resumen', { views: [{ showGridLines: true }] });
  styleTitleBanner(
    wsRes,
    'REPORTE EJECUTIVO DE PRODUCCIÓN',
    `Generado: ${new Date().toISOString().replace('T', ' ').slice(0, 19)} | Filtros: Desde ${filtros.desde || 'Todas'} · Hasta ${filtros.hasta || 'Todas'} · Línea ${filtros.linea || 'Todas'}`,
    4
  );

  wsRes.addRow([]);
  const hKpi = wsRes.addRow(['Indicador Clave (KPI)', 'Valor', 'Referencia', 'Estado']);
  styleHeaderRow(hKpi, THEME.slate);

  const kpis = [
    ['Total Producido (u)', metricas.total_producido, 'Unidades totales', 'Operativo'],
    ['Total Defectuoso / Scrap (u)', metricas.total_defectuoso, 'Descartes acumulados', metricas.porcentaje_defectuoso > 3 ? 'Atención' : 'Controlado'],
    ['Tasa de Descarte (%)', metricas.porcentaje_defectuoso / 100, 'Meta <= 2.50%', metricas.porcentaje_defectuoso > 3 ? 'Fuera de meta' : 'OK'],
    ['Lotes Procesados', metricas.total_registros, 'Registros consolidados', 'Auditado']
  ];
  kpis.forEach((k, idx) => {
    const row = wsRes.addRow(k);
    row.eachCell((cell, col) => {
      cell.font = { name: 'Calibri', size: 10, bold: col === 1 };
      cell.border = THIN_BORDER;
      if (idx === 2 && col === 2) cell.numFmt = '0.00%';
      else if (col === 2) cell.numFmt = '#,##0';
      if (col === 2) cell.alignment = { horizontal: 'right' };
    });
  });

  wsRes.addRow([]);
  const hTurno = wsRes.addRow(['Turno', 'Producido (u)', 'Defectuoso (u)', '% Descarte']);
  styleHeaderRow(hTurno, THEME.slate);
  for (const t of metricas.produccion_por_turno) {
    const r = wsRes.addRow([t.turno, t.total_producido, t.total_defectuoso, Number(t.pct_defectuoso) / 100]);
    r.eachCell((cell, col) => {
      cell.border = THIN_BORDER;
      if (col === 2 || col === 3) { cell.numFmt = '#,##0'; cell.alignment = { horizontal: 'right' }; }
      if (col === 4) { cell.numFmt = '0.00%'; cell.alignment = { horizontal: 'right' }; }
    });
  }

  wsRes.addRow([]);
  const hProd = wsRes.addRow(['Top Productos', 'Producido (u)', 'Defectuoso (u)', '% Descarte']);
  styleHeaderRow(hProd, THEME.slate);
  for (const p of metricas.top_productos) {
    const r = wsRes.addRow([p.producto, p.total_producido, p.total_defectuoso, Number(p.pct_defectuoso) / 100]);
    r.eachCell((cell, col) => {
      cell.border = THIN_BORDER;
      if (col === 2 || col === 3) { cell.numFmt = '#,##0'; cell.alignment = { horizontal: 'right' }; }
      if (col === 4) { cell.numFmt = '0.00%'; cell.alignment = { horizontal: 'right' }; }
    });
  }
  autoFitColumns(wsRes, 18, 36);

  const wsDet = wb.addWorksheet('Detalle', { views: [{ state: 'frozen', ySplit: 1 }] });
  const detHeaders = ['ID', 'Fecha', 'Turno', 'Línea', 'Producto', 'Cant. Producida', 'Cant. Defectuosa', '% Defectuoso', 'Operario'];
  styleHeaderRow(wsDet.addRow(detHeaders), THEME.navy);
  detalle.forEach((d, idx) => {
    const r = wsDet.addRow([
      d.id, d.fecha, safeCell(d.turno), safeCell(d.linea), safeCell(d.producto),
      d.cantidad_producida, d.cantidad_defectuosa,
      (Number(d.pct_defectuoso || 0)) / 100, safeCell(d.operario)
    ]);
    r.eachCell((cell, col) => {
      cell.border = THIN_BORDER;
      if (idx % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.zebra } };
      if (col === 6 || col === 7) { cell.numFmt = '#,##0'; cell.alignment = { horizontal: 'right' }; }
      if (col === 8) { cell.numFmt = '0.00%'; cell.alignment = { horizontal: 'right' }; }
    });
  });
  wsDet.autoFilter = { from: 'A1', to: `I${detalle.length + 1}` };
  autoFitColumns(wsDet, 10, 28);

  return Buffer.from(await wb.xlsx.writeBuffer());
}

// Reporte corporativo de 5 hojas para Pre-Liquidación RRHH, Asistencia, Control Médico y Auditoría
async function generatePayrollExcel(liquidacionData, asistenciaRows, medicasRows) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SGP & RRHH — Administración de Personal';
  wb.created = new Date();

  const { periodo, totales, por_sector, liquidaciones, alertas } = liquidacionData;
  const CURR = '"$" #,##0.00';

  // HOJA 1: Resumen Ejecutivo
  const wsRes = wb.addWorksheet('Resumen Ejecutivo', { views: [{ showGridLines: true }] });
  styleTitleBanner(
    wsRes,
    `RESUMEN EJECUTIVO DE NÓMINA Y RRHH — PERÍODO ${periodo}`,
    `Generado: ${new Date().toISOString().replace('T', ' ').slice(0, 19)} | Consolidación automática de asistencia, licencias y pre-liquidación`,
    7
  );

  wsRes.addRow([]);
  styleHeaderRow(wsRes.addRow(['Indicador de Nómina', 'Valor']), THEME.slate);
  const kpiList = [
    ['Dotación Liquidada', totales.dotacion, '#,##0'],
    ['Total Horas Normales', totales.total_horas_normales, '0.00'],
    ['Total Horas Extras 50%', totales.total_horas_extra_50, '0.00'],
    ['Total Horas Extras 100%', totales.total_horas_extra_100, '0.00'],
    ['Total Horas Nocturnas', totales.total_horas_nocturnas, '0.00'],
    ['Bruto Remunerativo Total', totales.total_bruto_remunerativo, CURR],
    ['Haberes No Remunerativos', totales.total_no_remunerativo, CURR],
    ['Total Deducciones / Retenciones', totales.total_deducciones, CURR],
    ['NETO TOTAL A PAGAR', totales.total_neto_a_pagar, CURR],
    ['Costo Laboral Empresa (inc. Contribuciones)', totales.total_costo_empresa, CURR],
    ['Con Presentismo / Sin Presentismo', `${totales.con_presentismo} / ${totales.sin_presentismo}`, '@']
  ];
  kpiList.forEach(([label, val, fmt], idx) => {
    const r = wsRes.addRow([label, val]);
    r.eachCell((cell, col) => {
      cell.font = { name: 'Calibri', size: 10, bold: col === 1 || idx === 8 };
      cell.border = THIN_BORDER;
      if (idx === 8) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.slateSoft } };
      if (col === 2) {
        cell.numFmt = fmt;
        cell.alignment = { horizontal: 'right' };
      }
    });
  });

  wsRes.addRow([]);
  styleHeaderRow(wsRes.addRow([
    'Sector', 'Dotación', 'Hs Normales', 'Hs Extra Tot.', 'Aus. Injust.', 'Bruto Remun.', 'Neto a Pagar'
  ]), THEME.slate);
  for (const s of por_sector) {
    const r = wsRes.addRow([
      s.sector, s.dotacion, s.horas_normales, s.horas_extra,
      s.ausencias_injustificadas, s.bruto_remunerativo, s.neto_a_pagar
    ]);
    r.eachCell((cell, col) => {
      cell.border = THIN_BORDER;
      if (col === 2 || col === 5) { cell.numFmt = '#,##0'; cell.alignment = { horizontal: 'right' }; }
      if (col === 3 || col === 4) { cell.numFmt = '0.00'; cell.alignment = { horizontal: 'right' }; }
      if (col === 6 || col === 7) { cell.numFmt = CURR; cell.alignment = { horizontal: 'right' }; }
    });
  }
  autoFitColumns(wsRes, 15, 40);

  // HOJA 2: Pre-Liquidación
  const wsLiq = wb.addWorksheet('Pre-Liquidación', { views: [{ state: 'frozen', ySplit: 1 }] });
  const liqHeaders = [
    'Legajo', 'CUIL', 'Apellido y Nombre', 'Sector', 'Puesto', 'Modalidad',
    'Estado', 'Días Trab.', 'Lic. Paga', 'Aus. Injust.', 'Hs Norm.',
    'HE 50%', 'HE 100%', 'Hs Noc.', 'Presentismo',
    'Bruto Remun.', 'No Remun.', 'Deducciones', 'NETO A PAGAR', 'Costo Empresa'
  ];
  styleHeaderRow(wsLiq.addRow(liqHeaders), THEME.navy);

  liquidaciones.forEach((l, idx) => {
    const r = wsLiq.addRow([
      safeCell(l.legajo), safeCell(l.cuil), safeCell(l.apellido_nombre), safeCell(l.sector), safeCell(l.puesto), l.modalidad_pago,
      l.estado_actual, l.dias_trabajados, l.dias_licencia_paga, l.dias_injustificados,
      l.horas_normales, l.horas_extra_50, l.horas_extra_100, l.horas_nocturnas,
      l.gana_presentismo ? 'SÍ' : 'NO',
      l.bruto_remunerativo, l.no_remunerativo, l.total_deducciones, l.neto_a_pagar, l.costo_total_empresa
    ]);
    r.eachCell((cell, col) => {
      cell.border = THIN_BORDER;
      cell.font = { name: 'Calibri', size: 9.5, bold: col === 19 };
      if (idx % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.zebra } };
      if (col >= 8 && col <= 10) { cell.numFmt = '#,##0'; cell.alignment = { horizontal: 'right' }; }
      if (col >= 11 && col <= 14) { cell.numFmt = '0.00'; cell.alignment = { horizontal: 'right' }; }
      if (col === 15) {
        cell.alignment = { horizontal: 'center' };
        if (!l.gana_presentismo) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.redBg } };
          cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: THEME.redText } };
        }
      }
      if (col >= 16) { cell.numFmt = CURR; cell.alignment = { horizontal: 'right' }; }
    });
  });

  // Fila totalizadora al cierre
  const totRow = wsLiq.addRow([
    'TOTALES', '', `${liquidaciones.length} legajos`, '', '', '', '',
    '', '', '',
    totales.total_horas_normales, totales.total_horas_extra_50, totales.total_horas_extra_100, totales.total_horas_nocturnas,
    '',
    totales.total_bruto_remunerativo, totales.total_no_remunerativo, totales.total_deducciones, totales.total_neto_a_pagar, totales.total_costo_empresa
  ]);
  totRow.eachCell((cell, col) => {
    cell.font = { name: 'Calibri', size: 10, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.slateSoft } };
    cell.border = THIN_BORDER;
    if (col >= 11 && col <= 14) { cell.numFmt = '0.00'; cell.alignment = { horizontal: 'right' }; }
    if (col >= 16) { cell.numFmt = CURR; cell.alignment = { horizontal: 'right' }; }
  });
  wsLiq.autoFilter = { from: 'A1', to: `T${liquidaciones.length + 1}` };
  autoFitColumns(wsLiq, 10, 28);

  // HOJA 3: Detalle Asistencia
  const wsAsis = wb.addWorksheet('Detalle Asistencia', { views: [{ state: 'frozen', ySplit: 1 }] });
  styleHeaderRow(wsAsis.addRow([
    'Fecha', 'Legajo', 'Apellido y Nombre', 'Sector', 'Turno', 'Estado Día',
    'Entrada', 'Salida', 'Hs Norm.', 'HE 50%', 'HE 100%', 'Hs Noc.', 'Tardanza (min)', 'Origen', 'Observaciones'
  ]), THEME.navy);
  asistenciaRows.forEach((a, idx) => {
    const r = wsAsis.addRow([
      a.fecha, safeCell(a.legajo), safeCell(a.apellido_nombre), safeCell(a.sector), safeCell(a.turno), a.estado_dia,
      a.hora_entrada, a.hora_salida, a.horas_normales, a.horas_extra_50, a.horas_extra_100,
      a.horas_nocturnas, a.tardanza_min, a.origen, safeCell(a.observaciones)
    ]);
    r.eachCell((cell, col) => {
      cell.border = THIN_BORDER;
      if (idx % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.zebra } };
      if (col >= 9 && col <= 12) { cell.numFmt = '0.00'; cell.alignment = { horizontal: 'right' }; }
      if (col === 13) { cell.numFmt = '#,##0'; cell.alignment = { horizontal: 'right' }; }
      if (col === 6 && ['AUSENTE_INJUSTIFICADO', 'ART', 'LICENCIA_MEDICA'].includes(a.estado_dia)) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: a.estado_dia === 'AUSENTE_INJUSTIFICADO' ? THEME.redBg : THEME.amberBg } };
      }
    });
  });
  wsAsis.autoFilter = { from: 'A1', to: `O${asistenciaRows.length + 1}` };
  autoFitColumns(wsAsis, 10, 32);

  // HOJA 4: Licencias y Médico
  const wsMed = wb.addWorksheet('Licencias y Médico', { views: [{ state: 'frozen', ySplit: 1 }] });
  styleHeaderRow(wsMed.addRow([
    'Legajo', 'Apellido y Nombre', 'Sector', 'Tipo', 'Desde', 'Hasta', 'Días',
    'Entidad / ART', 'N° Siniestro / Cert.', 'Certificado', 'Apto Reintegro', 'Estado', 'Diagnóstico / Observaciones'
  ]), 'FF78281F');
  medicasRows.forEach((m, idx) => {
    const r = wsMed.addRow([
      safeCell(m.legajo), safeCell(m.apellido_nombre), safeCell(m.sector), m.tipo, m.fecha_inicio, m.fecha_fin, m.dias_totales,
      safeCell(m.entidad_medica), safeCell(m.nro_siniestro_certificado), m.certificado_entregado ? 'ENTREGADO' : 'PENDIENTE',
      m.apto_reintegro, m.estado, safeCell(`${m.diagnostico_resumen}${m.observaciones ? ' — ' + m.observaciones : ''}`)
    ]);
    r.eachCell((cell, col) => {
      cell.border = THIN_BORDER;
      if (col === 10 && !m.certificado_entregado) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.redBg } };
        cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: THEME.redText } };
      } else if (idx % 2 === 1) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.zebra } };
      }
    });
  });
  wsMed.autoFilter = { from: 'A1', to: `M${medicasRows.length + 1}` };
  autoFitColumns(wsMed, 10, 38);

  // HOJA 5: Auditoría y Alertas
  const wsAl = wb.addWorksheet('Auditoría y Alertas', { views: [{ state: 'frozen', ySplit: 1 }] });
  styleHeaderRow(wsAl.addRow(['Severidad', 'Categoría', 'Legajo', 'Empleado', 'Detalle de Alerta']), THEME.slate);
  alertas.forEach(a => {
    const r = wsAl.addRow([a.severidad.toUpperCase(), safeCell(a.categoria), safeCell(a.legajo), safeCell(a.empleado), safeCell(a.mensaje)]);
    r.eachCell((cell, col) => {
      cell.border = THIN_BORDER;
      if (col === 1) {
        const bg = a.severidad === 'alta' ? THEME.redBg : (a.severidad === 'media' ? THEME.amberBg : THEME.slateSoft);
        const fg = a.severidad === 'alta' ? THEME.redText : (a.severidad === 'media' ? THEME.amberText : THEME.navy);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: fg } };
        cell.alignment = { horizontal: 'center' };
      }
    });
  });
  autoFitColumns(wsAl, 12, 60);

  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function generatePersonalExcel(empleados) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Padrón de Personal', { views: [{ state: 'frozen', ySplit: 1 }] });
  styleHeaderRow(ws.addRow([
    'Legajo', 'CUIL', 'Apellido y Nombre', 'Sector', 'Puesto', 'Categoría',
    'Convenio', 'Turno Habitual', 'Fecha Ingreso', 'Modalidad', 'Valor Hora', 'Sueldo Básico', 'Estado', 'Obra Social'
  ]), THEME.navy);
  empleados.forEach((e, idx) => {
    const r = ws.addRow([
      safeCell(e.legajo), safeCell(e.cuil), safeCell(e.apellido_nombre), safeCell(e.sector), safeCell(e.puesto), safeCell(e.categoria),
      safeCell(e.convenio), safeCell(e.turno_habitual), e.fecha_ingreso, e.modalidad_pago,
      e.valor_hora, e.sueldo_basico, e.estado_actual, safeCell(e.obra_social)
    ]);
    r.eachCell((cell, col) => {
      cell.border = THIN_BORDER;
      if (idx % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.zebra } };
      if (col === 11 || col === 12) { cell.numFmt = '"$" #,##0.00'; cell.alignment = { horizontal: 'right' }; }
    });
  });
  ws.autoFilter = { from: 'A1', to: `N${empleados.length + 1}` };
  autoFitColumns(ws, 10, 30);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = {
  generateExcelReport,
  generatePayrollExcel,
  generatePersonalExcel
};
