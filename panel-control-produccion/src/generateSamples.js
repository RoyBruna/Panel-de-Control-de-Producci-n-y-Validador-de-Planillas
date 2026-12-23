const path = require('path');
const fs = require('fs');
const ExcelJS = require('exceljs');

async function generateAllSamples() {
  const dataDir = path.join(__dirname, '..', 'data');
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const mm = String(m).padStart(2, '0');
  const yy = String(y).slice(-2);
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const mesTxt = meses[m - 1];

  // 1. Planilla RRHH deliberadamente desordenada, multi-hoja, con celdas agrupadas, formatos mixtos y 2 errores editables
  const wb = new ExcelJS.Workbook();

  const ws1 = wb.addWorksheet('Planta Turnos');
  ws1.mergeCells('A1:L1');
  ws1.getCell('A1').value = 'INDUSTRIAS DEL OESTE S.A. — PARTE QUINCENAL DE ASISTENCIA Y HORAS';
  ws1.getCell('A1').font = { bold: true, size: 13 };
  ws1.mergeCells('A2:L2');
  ws1.getCell('A2').value = 'Enviado por Jefatura de Planta (formato sin estandarizar con celdas agrupadas y abreviaturas)';
  ws1.addRow([]);

  const hdr = [
    'N° Leg.', 'Ap. y Nombre', 'Área / Sector', 'Fec.', 'Horario',
    'Nov. / Est.', 'Ing.', 'Egr.', 'Hs Norm', 'HE 50%', 'HE 100%', 'Obs / Cert. Médico'
  ];
  ws1.addRow(hdr);

  ws1.addRow(['OP-101', 'Pérez, Gabriel', 'Planta - Línea 1', `22/${mm}/${y}`, 'TM', 'P', '06:00', '16:00', '8,0', '2 hs', '-', 'Producción normal']);
  ws1.addRow(['OP-102', 'López, Mariana', '', '', 'TT', 'PRES', '14:00', '22:30', '08:00', '0,5', '', '']);
  ws1.addRow(['OP-103', 'Gómez, Carlos Alberto', 'Planta - Línea 2', `22-${mesTxt}-${yy}`, 'TN', 'OK', '22:00', '06:00', '', '', '', 'Turno nocturno completo']);
  ws1.addRow(['OP-104', 'Rossi, Facundo', 'Planta - Línea 3', `${y}-${mm}-22`, 'Mañana', '', '', '', '0', '', '', 'Presenta certificado médico por reposo 48 hs']);
  ws1.addRow(['OP-199', 'Peralta, Lucas', 'Planta - Línea 1', `23/${mm}/${y}`, 'Tarde', 'P', '14:00', '22:00', '8', '1,5', '0', 'Ingreso eventual cobertura']);
  ws1.addRow(['OP-105', 'Medina, Andrea', 'Planta - Línea 3', `32/${mm}/${y}`, 'Tarde', 'P', '14:00', '22:00', '8', '0', '0', 'Fecha tipeada mal por supervisor']);
  ws1.addRow(['TOTAL HORAS', '', '', '', '', '', '', '', '32', '4', '0', '']);
  ws1.addRow(['Firma Supervisor: ___________________']);

  const ws2 = wb.addWorksheet('Logística y Manto');
  ws2.addRow(['REPORTE SEMANAL LOGÍSTICA Y MANTENIMIENTO']);
  ws2.addRow([]);
  ws2.addRow(hdr);
  ws2.addRow(['LOG-201', 'Silva, Martín', 'Logística y Despacho', `22/${mm}/${y}`, 'M', 'P', '06:00', '16:00', '8', '2', '0', 'Despacho camiones']);
  ws2.addRow(['LOG-203', 'Morales, Hugo', 'Logística y Despacho', `22/${mm}/${y}`, 'Rot', 'ART', '', '', '0', '0', '0', 'Continúa siniestro ART-2026-88412']);
  ws2.addRow(['MNT-301', 'Navarro, Joaquín', 'Mantenimiento Industrial', `23/${mm}/${y}`, 'M', 'FT', '06:00', '14:00', '8', '0', '8', 'Guardia parada programada']);
  ws2.addRow(['MNT-302', 'Ferreyra, Ignacio', 'Mantenimiento Industrial', `23/${mm}/${y}`, 'M', 'P', '06:00', '14:00', '-8', '0', '0', 'Signo negativo por error de carga']);
  ws2.addRow(['SUBTOTAL', '', '', '', '', '', '', '', '8', '2', '8', '']);

  await wb.xlsx.writeFile(path.join(dataDir, 'parte_rrhh_desordenado.xlsx'));

  // 2. Planilla de Padrón de Personal con formato moneda argentina
  const wb2 = new ExcelJS.Workbook();
  const wsP = wb2.addWorksheet('Nómina Alta');
  wsP.addRow(['PADRÓN DE ALTAS Y ACTUALIZACIÓN DE PERSONAL — RRHH']);
  wsP.addRow([]);
  wsP.addRow([
    'Legajo', 'CUIL', 'Apellido y Nombre', 'Área', 'Cargo', 'CCT',
    'Turno', 'Modalidad', 'Tarifa Hora', 'Básico Mensual', 'Ingreso', 'Estado', 'Obra Social'
  ]);
  wsP.addRow(['OP-120', '20-37654321-4', 'Sosa, Micaela', 'Planta - Línea 2', 'Operaria de Control', 'Alimentación', 'Mañana', 'Jornalizado', '$ 7.350,00', '$ 0', `01/${mm}/${y}`, 'Activo', 'OSPIA']);
  wsP.addRow(['LOG-215', '20-34987612-8', 'Benítez, Natalia', 'Logística y Despacho', 'Analista de Tráfico', 'Camioneros', 'Tarde', 'Mensual', '$ 0', '$ 1.540.000,00', '15/06/2023', 'Activo', 'OSCHOCA']);
  wsP.addRow(['MNT-310', '20-31884511-2', 'Vidal, Renato', 'Mantenimiento Industrial', 'Soldador Calificado', 'UOM', 'Rotativo', 'Hora', '$ 9.200,50', '-', '10/03/2021', 'Activo', 'OSUOMRA']);

  await wb2.xlsx.writeFile(path.join(dataDir, 'padron_personal_ejemplo.xlsx'));
  console.log('[OK] Planillas de ejemplo RRHH generadas en data/');
}

if (require.main === module) {
  generateAllSamples().catch(err => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { generateAllSamples };
