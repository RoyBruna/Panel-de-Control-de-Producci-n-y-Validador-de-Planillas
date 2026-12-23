const XLSX = require('xlsx');
const { getEmpleadoByLegajo, getEmpleadoByNombre, getReglasRRHH, db } = require('../db');

function normalizeText(str) {
  return String(str ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[°º#./\\()\[\]:;%]+/g, ' ')
    .replace(/[\s\-_]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

const DESTINATION_SCHEMAS = {
  RRHH_ASISTENCIA: {
    label: 'Asistencia, Turnos y Novedades Diarias',
    fields: [
      { key: 'legajo', label: 'Legajo', required: true, aliases: ['legajo', 'nro_legajo', 'n_leg', 'n_legajo', 'leg', 'codigo_empleado', 'cod_emp', 'id_empleado', 'ficha', 'nro_ficha'] },
      { key: 'apellido_nombre', label: 'Apellido y Nombre', required: false, aliases: ['apellido_nombre', 'apellido_y_nombre', 'ap_y_nombre', 'ap_y_nom', 'empleado', 'nombre', 'operario', 'trabajador', 'personal', 'colaborador', 'nombre_completo'] },
      { key: 'sector', label: 'Sector / Área', required: false, aliases: ['sector', 'area', 'area_sector', 'departamento', 'depto', 'planta', 'linea', 'centro_costo', 'unidad'] },
      { key: 'fecha', label: 'Fecha', required: true, aliases: ['fecha', 'fec', 'dia', 'date', 'fecha_jornada', 'jornada'] },
      { key: 'turno', label: 'Turno', required: false, aliases: ['turno', 'horario', 'shift', 'franja', 'turno_asignado'] },
      { key: 'estado_dia', label: 'Estado / Novedad', required: false, aliases: ['estado_dia', 'estado', 'novedad', 'nov_est', 'nov', 'asistencia', 'presentismo', 'condicion', 'motivo', 'situacion', 'cod_nov', 'codigo_novedad'] },
      { key: 'hora_entrada', label: 'Hora Entrada', required: false, aliases: ['hora_entrada', 'entrada', 'ing', 'ingreso', 'hora_ing', 'fichada_entrada', 'inicio'] },
      { key: 'hora_salida', label: 'Hora Salida', required: false, aliases: ['hora_salida', 'salida', 'egr', 'egreso', 'hora_egr', 'fichada_salida', 'fin'] },
      { key: 'horas_normales', label: 'Horas Normales', required: false, aliases: ['horas_normales', 'hs_norm', 'hs_normales', 'horas_trabajadas', 'hs_trabajadas', 'horas', 'hs', 'cant_horas', 'jornada_hs', 'hs_comunes', 'horas_comunes'] },
      { key: 'horas_extra_50', label: 'Horas Extra 50%', required: false, aliases: ['horas_extra_50', 'he_50', 'hs_50', 'extras_50', 'horas_extra', 'hs_extra', 'hs_extras', 'extra_50', 'h_50'] },
      { key: 'horas_extra_100', label: 'Horas Extra 100%', required: false, aliases: ['horas_extra_100', 'he_100', 'hs_100', 'extras_100', 'extra_100', 'h_100', 'hs_feriado'] },
      { key: 'horas_nocturnas', label: 'Horas Nocturnas', required: false, aliases: ['horas_nocturnas', 'hs_nocturnas', 'hs_noc', 'nocturnidad', 'nocturnas', 'h_noc'] },
      { key: 'tardanza_min', label: 'Tardanza (min)', required: false, aliases: ['tardanza_min', 'tardanza', 'tardanzas', 'min_tarde', 'demora', 'llegada_tarde', 'atraso'] },
      { key: 'observaciones', label: 'Observaciones / Cert. Médico', required: false, aliases: ['observaciones', 'obs', 'obs_cert_medico', 'comentarios', 'detalle', 'nota', 'certificado', 'diagnostico', 'aclaracion'] }
    ]
  },
  RRHH_PERSONAL: {
    label: 'Padrón de Personal y Legajos',
    fields: [
      { key: 'legajo', label: 'Legajo', required: true, aliases: ['legajo', 'nro_legajo', 'n_leg', 'leg', 'ficha', 'codigo'] },
      { key: 'apellido_nombre', label: 'Apellido y Nombre', required: true, aliases: ['apellido_nombre', 'apellido_y_nombre', 'ap_y_nombre', 'nombre', 'empleado', 'operario', 'nombre_completo'] },
      { key: 'cuil', label: 'CUIL / DNI', required: false, aliases: ['cuil', 'cuit', 'dni', 'documento', 'nro_doc'] },
      { key: 'sector', label: 'Sector / Área', required: true, aliases: ['sector', 'area', 'departamento', 'depto', 'planta', 'area_sector'] },
      { key: 'puesto', label: 'Puesto / Cargo', required: false, aliases: ['puesto', 'cargo', 'funcion', 'rol', 'tarea'] },
      { key: 'categoria', label: 'Categoría', required: false, aliases: ['categoria', 'cat', 'grado', 'nivel'] },
      { key: 'convenio', label: 'Convenio / CCT', required: false, aliases: ['convenio', 'cct', 'sindicato', 'gremio'] },
      { key: 'turno_habitual', label: 'Turno Habitual', required: false, aliases: ['turno_habitual', 'turno', 'horario'] },
      { key: 'fecha_ingreso', label: 'Fecha Ingreso', required: false, aliases: ['fecha_ingreso', 'ingreso', 'fec_ingreso', 'alta', 'fecha_alta'] },
      { key: 'modalidad_pago', label: 'Modalidad (HORA/MENSUAL)', required: false, aliases: ['modalidad_pago', 'modalidad', 'tipo_pago', 'liquidacion', 'jornal_mensual'] },
      { key: 'valor_hora', label: 'Valor Hora ($)', required: false, aliases: ['valor_hora', 'valor_hs', 'jornal_hora', 'tarifa_hora', 'precio_hora', 'vh'] },
      { key: 'sueldo_basico', label: 'Sueldo Básico ($)', required: false, aliases: ['sueldo_basico', 'basico', 'sueldo', 'salario', 'remuneracion', 'haber_basico'] },
      { key: 'estado_actual', label: 'Estado Actual', required: false, aliases: ['estado_actual', 'estado', 'situacion', 'status'] },
      { key: 'obra_social', label: 'Obra Social', required: false, aliases: ['obra_social', 'os', 'prepaga', 'cobertura'] },
      { key: 'observaciones', label: 'Observaciones', required: false, aliases: ['observaciones', 'obs', 'notas', 'comentarios'] }
    ]
  },
  RRHH_NOVEDADES: {
    label: 'Novedades de Pago / Ítems (Bonos, Adelantos, Descuentos)',
    fields: [
      { key: 'legajo', label: 'Legajo', required: true, aliases: ['legajo', 'nro_legajo', 'n_leg', 'leg', 'ficha'] },
      { key: 'apellido_nombre', label: 'Apellido y Nombre', required: false, aliases: ['apellido_nombre', 'apellido_y_nombre', 'empleado', 'nombre', 'operario'] },
      { key: 'periodo', label: 'Período (YYYY-MM)', required: false, aliases: ['periodo', 'mes', 'liquidacion', 'mes_anio'] },
      { key: 'concepto_codigo', label: 'Código / Nombre Ítem', required: true, aliases: ['concepto_codigo', 'codigo', 'concepto', 'item', 'rubro', 'tipo_novedad', 'descripcion_item'] },
      { key: 'cantidad', label: 'Cantidad', required: false, aliases: ['cantidad', 'cant', 'unidades', 'dias'] },
      { key: 'monto_manual', label: 'Importe ($)', required: true, aliases: ['monto_manual', 'monto', 'importe', 'valor', 'pesos', 'total', 'adelanto', 'bono'] },
      { key: 'observaciones', label: 'Observaciones', required: false, aliases: ['observaciones', 'obs', 'motivo', 'detalle', 'comentarios'] }
    ]
  },
  PRODUCCION: {
    label: 'Control de Producción y Scrap',
    fields: [
      { key: 'fecha', label: 'Fecha', required: true, aliases: ['fecha', 'date', 'fec', 'dia'] },
      { key: 'turno', label: 'Turno', required: true, aliases: ['turno', 'shift', 'horario'] },
      { key: 'linea', label: 'Línea de Producción', required: true, aliases: ['linea', 'line', 'linea_produccion', 'linea_prod', 'maquina', 'sector'] },
      { key: 'producto', label: 'Producto / Pieza', required: true, aliases: ['producto', 'product', 'item', 'articulo', 'codigo_producto', 'pieza'] },
      { key: 'cantidad_producida', label: 'Cantidad Producida', required: true, aliases: ['cantidad_producida', 'cant_producida', 'producido', 'produccion', 'unidades_producidas', 'cant_prod', 'qty_produced'] },
      { key: 'cantidad_defectuosa', label: 'Cantidad Defectuosa / Scrap', required: true, aliases: ['cantidad_defectuosa', 'cant_defectuosa', 'defectuoso', 'defectos', 'unidades_defectuosas', 'cant_def', 'qty_defective', 'scrap', 'rechazo'] },
      { key: 'operario', label: 'Operario Responsable', required: true, aliases: ['operario', 'operador', 'operator', 'responsable', 'empleado', 'legajo_operario'] }
    ]
  }
};

const SPANISH_MONTHS = {
  ene: 1, enero: 1, jan: 1,
  feb: 2, febrero: 2,
  mar: 3, marzo: 3,
  abr: 4, abril: 4, apr: 4,
  may: 5, mayo: 5,
  jun: 6, junio: 6,
  jul: 7, julio: 7,
  ago: 8, agosto: 8, aug: 8,
  sep: 9, sept: 9, septiembre: 9, set: 9, setiembre: 9,
  oct: 10, octubre: 10,
  nov: 11, noviembre: 11,
  dic: 12, diciembre: 12, dec: 12
};

function isValidYMD(y, m, d) {
  if (y < 1950 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function formatYMD(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// Parseo resiliente de fechas: seriales Excel, ISO, DD/MM/AA(AA) y fechas textuales en español
function parseFlexibleDate(val) {
  if (val === undefined || val === null || val === '') return null;

  if (typeof val === 'number') {
    if (val < 18000 || val > 80000) return null;
    const parsed = XLSX.SSF.parse_date_code(val);
    if (!parsed || !isValidYMD(parsed.y, parsed.m, parsed.d)) return null;
    return formatYMD(parsed.y, parsed.m, parsed.d);
  }

  if (val instanceof Date && !isNaN(val)) {
    return val.toISOString().slice(0, 10);
  }

  const raw = String(val)
    .replace(/\u00A0/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/^(lunes|martes|miercoles|miércoles|jueves|viernes|sabado|sábado|domingo)[\s,]+/i, '');

  if (!raw || raw === '-' || raw === 's/d' || raw === 'n/a') return null;

  // YYYY-MM-DD o YYYY/MM/DD
  const iso = raw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    return isValidYMD(y, m, d) ? formatYMD(y, m, d) : null;
  }

  // DD/MM/YYYY o DD-MM-YY
  const dmy = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    let y = Number(dmy[3]);
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    return isValidYMD(y, m, d) ? formatYMD(y, m, d) : null;
  }

  // Texto en español: "15 nov 2026", "15-dic-26", "4 de diciembre de 2026"
  const txt = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+de\s+/g, ' ');
  const mTxt = txt.match(/^(\d{1,2})[\s\-/.]+([a-z]{3,12})[\s\-/.]+(\d{2,4})/);
  if (mTxt && SPANISH_MONTHS[mTxt[2]]) {
    const d = Number(mTxt[1]);
    const m = SPANISH_MONTHS[mTxt[2]];
    let y = Number(mTxt[3]);
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    return isValidYMD(y, m, d) ? formatYMD(y, m, d) : null;
  }

  return null;
}

// Parseo tolerante de números: coma decimal argentina, miles con punto, monedas, "08:30" y sufijos "8 hs"
function parseFlexibleNumber(val, opts = {}) {
  if (val === undefined || val === null || val === '') return null;

  if (typeof val === 'number') {
    if (Number.isNaN(val)) return null;
    if (opts.asHours && val > 0 && val < 1) {
      return Math.round(val * 24 * 100) / 100;
    }
    return Math.round(val * 100) / 100;
  }

  let s = String(val).replace(/\u00A0/g, ' ').trim();
  if (!s || /^(-|n\/a|s\/d|s\/n|na|ninguno|no)$/i.test(s)) return null;

  // Duración HH:MM (ej. "08:30" -> 8.5 hs)
  if (opts.asHours) {
    const hm = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (hm) {
      return Math.round((Number(hm[1]) + Number(hm[2]) / 60) * 100) / 100;
    }
    const hmText = s.match(/^(\d{1,2})\s*h(?:s|r|rs)?\s*(\d{1,2})\s*m/i);
    if (hmText) {
      return Math.round((Number(hmText[1]) + Number(hmText[2]) / 60) * 100) / 100;
    }
  }

  // Limpiar símbolos de moneda y unidades
  s = s.replace(/[$€£]/g, '')
    .replace(/\b(ars|usd|hs|hrs|hr|h|min|mins|u|unid|unidades)\b/gi, '')
    .replace(/\s+/g, '');

  // Formato argentino con miles y coma decimal: "1.250,50" o "7.400"
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^-?\d+,\d+$/.test(s)) {
    // Coma decimal simple: "8,5"
    s = s.replace(',', '.');
  } else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    // Formato anglosajón: "1,250.50"
    s = s.replace(/,/g, '');
  }

  const num = Number(s);
  if (Number.isNaN(num)) return null;
  return Math.round(num * 100) / 100;
}

function parseTimeHHMM(val) {
  if (val === undefined || val === null || val === '') return '';
  if (typeof val === 'number' && val >= 0 && val < 1.5) {
    const totalMin = Math.round((val % 1) * 24 * 60);
    const h = Math.floor(totalMin / 60) % 24;
    const m = totalMin % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  const s = String(val).trim().replace(/\s*(hs|h|hrs)$/i, '');
  const m = s.match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?$/);
  if (m) {
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    }
  }
  return '';
}

// Calcula horas totales y nocturnas (21:00 a 06:00, Art. 200 LCT) contemplando turnos que cruzan medianoche
function computeHoursFromTimes(entrada, salida) {
  if (!entrada || !salida) return null;
  const [h1, m1] = entrada.split(':').map(Number);
  const [h2, m2] = salida.split(':').map(Number);
  if ([h1, m1, h2, m2].some(Number.isNaN)) return null;

  let startMin = h1 * 60 + m1;
  let endMin = h2 * 60 + m2;
  if (endMin <= startMin) endMin += 24 * 60;
  const totalMin = endMin - startMin;
  if (totalMin <= 0 || totalMin > 24 * 60) return null;

  // Calcular intersección minuto a minuto con franja nocturna [21:00..24:00) y [00:00..06:00)
  let nightMin = 0;
  for (let t = startMin; t < endMin; t++) {
    const mod = t % (24 * 60);
    if (mod >= 21 * 60 || mod < 6 * 60) nightMin++;
  }

  return {
    totalHours: Math.round((totalMin / 60) * 100) / 100,
    nightHours: Math.round((nightMin / 60) * 100) / 100
  };
}

function normalizeEstadoDia(rawEstado, rawObs = '') {
  const s = normalizeText(rawEstado);
  const obs = normalizeText(rawObs);

  if (!s) {
    if (/(art|siniestro|accidente)/.test(obs)) return 'ART';
    if (/(certificado|medico|reposo|enfermedad|lumbalgia|gripe|parte_medico)/.test(obs)) return 'LICENCIA_MEDICA';
    if (/(vacacion|licencia_anual)/.test(obs)) return 'VACACIONES';
    if (/(franco|descanso)/.test(obs)) return 'FRANCO';
    if (/(feriado)/.test(obs)) return 'FERIADO_TRABAJADO';
    if (/(suspensi|sancion)/.test(obs)) return 'SUSPENSION';
    if (/(falta|ausente|sin_aviso|injustif)/.test(obs)) return 'AUSENTE_INJUSTIFICADO';
    return 'PRESENTE';
  }

  if (/^(p|pres|presente|asist|asistio|ok|trab|trabajado|normal|si|1)$/.test(s)) return 'PRESENTE';
  if (/(art|accidente|siniestro|in_itinere)/.test(s)) return 'ART';
  if (/(lm|cm|med|enferm|reposo|cert|lic_med|licencia_medica|parte_med|carpeta)/.test(s)) return 'LICENCIA_MEDICA';
  if (/(vac|lic_anual|vacaciones|v)$/.test(s) || s === 'v') return 'VACACIONES';
  if (/(franco|descanso|libre|compensatorio)/.test(s) || s === 'f' || s === 'fr') return 'FRANCO';
  if (/(feriado|ft|fer)/.test(s)) return 'FERIADO_TRABAJADO';
  if (/(susp|sancion)/.test(s)) return 'SUSPENSION';
  if (/(gremial|sindical)/.test(s)) return 'PERMISO_GREMIAL';
  if (/(duelo|examen|paternidad|maternidad|casamiento|mudanza|lic_esp|licencia_especial)/.test(s)) return 'LICENCIA_ESPECIAL';
  if (/(aj|just|ausente_just|falta_just|licencia)/.test(s)) return 'AUSENTE_JUSTIFICADO';
  if (/(ai|injust|falta|aus|ausente|no_vino|sin_aviso|0)$/.test(s)) return 'AUSENTE_INJUSTIFICADO';

  return 'PRESENTE';
}

function normalizeTurno(rawTurno, entrada = '') {
  const s = normalizeText(rawTurno);
  if (/^(m|tm|manana|dia|diurno|1|turno_1|primero)$/.test(s) || s.includes('manana')) return 'Mañana';
  if (/^(t|tt|tarde|vespertino|2|turno_2|segundo)$/.test(s) || s.includes('tarde')) return 'Tarde';
  if (/^(n|tn|noche|nocturno|3|turno_3|tercero)$/.test(s) || s.includes('noche') || s.includes('noct')) return 'Noche';
  if (/^(r|rot|rotativo)$/.test(s) || s.includes('rotat')) return 'Rotativo';
  if (/^(f|fr|franco)$/.test(s)) return 'Franco';

  if (entrada) {
    const h = Number(entrada.split(':')[0]);
    if (!Number.isNaN(h)) {
      if (h >= 21 || h < 5) return 'Noche';
      if (h >= 13) return 'Tarde';
      return 'Mañana';
    }
  }
  return rawTurno ? String(rawTurno).trim() : 'Mañana';
}

function normalizeEstadoEmpleado(raw) {
  const s = normalizeText(raw);
  if (!s || /(act|vigente|trabajando|alta)/.test(s)) return 'ACTIVO';
  if (/(art|accidente)/.test(s)) return 'ART';
  if (/(med|enferm|lic_med|carpeta)/.test(s)) return 'LICENCIA_MEDICA';
  if (/(vac)/.test(s)) return 'VACACIONES';
  if (/(susp)/.test(s)) return 'SUSPENDIDO';
  if (/(baja|egres|desvincul|renuncia)/.test(s)) return 'BAJA';
  return 'ACTIVO';
}

function normalizeModalidad(raw, sueldoBasico, valorHora) {
  const s = normalizeText(raw);
  if (/(mens|mes|fijo|fuera)/.test(s)) return 'MENSUAL';
  if (/(hor|jornal|quinc)/.test(s)) return 'HORA';
  if (sueldoBasico > 0 && (!valorHora || valorHora === 0)) return 'MENSUAL';
  return 'HORA';
}

// Expande celdas combinadas (!merges) sobre una matriz 2D para no perder fechas o sectores agrupados
function sheetToMatrix(sheet) {
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true });
  const merges = sheet['!merges'] || [];
  for (const range of merges) {
    const startRow = range.s.r;
    const startCol = range.s.c;
    const val = matrix[startRow] ? matrix[startRow][startCol] : null;
    if (val === null || val === undefined || val === '') continue;
    // Evitar replicar banners de título que abarcan más de 3 columnas en una sola fila
    const isHorizontalBanner = range.s.r === range.e.r && (range.e.c - range.s.c) >= 3;
    if (isHorizontalBanner) continue;

    for (let r = range.s.r; r <= range.e.r; r++) {
      if (!matrix[r]) matrix[r] = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        if (matrix[r][c] === null || matrix[r][c] === undefined || matrix[r][c] === '') {
          matrix[r][c] = val;
        }
      }
    }
  }
  return matrix;
}

function isRowEmpty(row) {
  if (!Array.isArray(row)) return true;
  return row.every(v => v === null || v === undefined || String(v).trim() === '');
}

function isSummaryOrNoiseRow(row) {
  if (isRowEmpty(row)) return true;
  const nonEmpty = row.filter(v => v !== null && v !== undefined && String(v).trim() !== '');
  const joined = normalizeText(nonEmpty.slice(0, 3).join(' '));
  if (/^(total|totales|subtotal|promedio|resumen_general|firma|elaboro|aprobo|reviso|supervisor|notas_al_pie|referencias|leyenda)/.test(joined)) {
    return true;
  }
  // Fila separadora con un solo texto descriptivo largo (sin números ni fechas)
  if (nonEmpty.length === 1 && typeof nonEmpty[0] === 'string' && nonEmpty[0].trim().length > 2) {
    return true;
  }
  return false;
}

function scoreHeaderRowForSchema(row, schema) {
  if (!Array.isArray(row)) return { score: -10, matches: 0 };
  const cells = row.map(c => (c === null || c === undefined ? '' : String(c).trim())).filter(Boolean);
  if (cells.length < 2) return { score: -10, matches: 0 };

  let score = 0;
  let matches = 0;
  let numericCount = 0;
  const matchedFields = new Set();

  for (const cell of cells) {
    if (!Number.isNaN(Number(cell.replace(',', '.')))) {
      numericCount++;
      continue;
    }
    const norm = normalizeText(cell);
    if (!norm) continue;

    for (const f of schema.fields) {
      if (matchedFields.has(f.key)) continue;
      if (f.aliases.includes(norm)) {
        score += 12;
        matches++;
        matchedFields.add(f.key);
        break;
      } else if (f.aliases.some(a => a.length >= 4 && (norm.includes(a) || a.includes(norm)))) {
        score += 6;
        matches++;
        matchedFields.add(f.key);
        break;
      }
    }
  }

  // Penalizar filas que son mayormente numéricas (son datos, no encabezados)
  if (numericCount / cells.length > 0.4) score -= 12;
  // Bonus por variedad de columnas de texto
  score += Math.min(cells.length, 10) * 0.5;
  return { score, matches };
}

function detectHeaderRow(matrix, destino) {
  const schema = DESTINATION_SCHEMAS[destino] || DESTINATION_SCHEMAS.RRHH_ASISTENCIA;
  const maxScan = Math.min(matrix.length, 25);
  let bestRow = 0;
  let bestScore = -Infinity;

  for (let r = 0; r < maxScan; r++) {
    const row = matrix[r];
    if (isRowEmpty(row)) continue;
    const { score, matches } = scoreHeaderRowForSchema(row, schema);
    // Bonus si la fila siguiente no está vacía y parece contener datos
    let nextBonus = 0;
    if (r + 1 < matrix.length && !isRowEmpty(matrix[r + 1])) {
      nextBonus = 2;
    }
    const total = score + nextBonus;
    if (matches > 0 && total > bestScore) {
      bestScore = total;
      bestRow = r;
    } else if (bestScore === -Infinity && total > bestScore) {
      bestScore = total;
      bestRow = r;
    }
  }
  return { headerRowIndex: bestRow, score: bestScore };
}

function detectBestDestination(matrix) {
  let bestDest = 'RRHH_ASISTENCIA';
  let bestScore = -Infinity;
  for (const dest of Object.keys(DESTINATION_SCHEMAS)) {
    const res = detectHeaderRow(matrix, dest);
    if (res.score > bestScore) {
      bestScore = res.score;
      bestDest = dest;
    }
  }
  return bestDest;
}

function extractHeadersFromRow(row) {
  const headers = [];
  const seen = {};
  const maxCols = Array.isArray(row) ? row.length : 0;
  for (let c = 0; c < maxCols; c++) {
    const raw = row[c] !== null && row[c] !== undefined ? String(row[c]).replace(/\s+/g, ' ').trim() : '';
    const base = raw || `Columna_${c + 1}`;
    if (seen[base]) {
      seen[base]++;
      headers.push(`${base} (${seen[base]})`);
    } else {
      seen[base] = 1;
      headers.push(base);
    }
  }
  return headers;
}

function autoMapColumns(headers, destino, customMapping = null) {
  const schema = DESTINATION_SCHEMAS[destino] || DESTINATION_SCHEMAS.RRHH_ASISTENCIA;
  const usedFields = new Set();
  const mapping = {};
  const details = [];

  if (customMapping && typeof customMapping === 'object') {
    for (const h of headers) {
      const assigned = customMapping[h] || '';
      mapping[h] = assigned;
      if (assigned) usedFields.add(assigned);
      details.push({
        rawHeader: h,
        field: assigned,
        confidence: assigned ? 'custom' : 'unmapped'
      });
    }
    return { mapping, details };
  }

  for (const h of headers) {
    const norm = normalizeText(h);
    let matched = '';
    let confidence = 'unmapped';

    // 1. Exact alias match
    for (const f of schema.fields) {
      if (usedFields.has(f.key)) continue;
      if (f.aliases.includes(norm)) {
        matched = f.key;
        confidence = 'exact';
        break;
      }
    }

    // 2. Partial token / fuzzy Levenshtein match
    if (!matched && norm && !norm.startsWith('columna_')) {
      let bestSim = 0;
      let bestField = '';
      for (const f of schema.fields) {
        if (usedFields.has(f.key)) continue;
        for (const alias of f.aliases) {
          if (alias.length >= 4 && (norm.includes(alias) || alias.includes(norm))) {
            const sim = 0.85;
            if (sim > bestSim) {
              bestSim = sim;
              bestField = f.key;
            }
          } else if (alias.length >= 4) {
            const dist = levenshtein(norm, alias);
            const maxLen = Math.max(norm.length, alias.length);
            const sim = 1 - dist / maxLen;
            if (sim >= 0.72 && sim > bestSim) {
              bestSim = sim;
              bestField = f.key;
            }
          }
        }
      }
      if (bestField) {
        matched = bestField;
        confidence = 'suggested';
      }
    }

    if (matched) usedFields.add(matched);
    mapping[h] = matched;
    details.push({ rawHeader: h, field: matched, confidence });
  }

  return { mapping, details };
}

function getCanonicalObject(headers, rowArray, mapping) {
  const obj = {};
  const rawObj = {};
  for (let i = 0; i < headers.length; i++) {
    const h = headers[i];
    const val = i < rowArray.length ? rowArray[i] : null;
    rawObj[h] = val;
    const field = mapping[h];
    if (field && (obj[field] === undefined || obj[field] === null || obj[field] === '')) {
      obj[field] = val;
    }
  }
  return { obj, rawObj };
}

// Analiza cualquier libro (.xlsx/.xls/.csv), sugiere destino, detecta encabezados, mapea columnas y ejecuta dry-run de validación
function analyzeWorkbook(buffer, options = {}) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  if (!wb.SheetNames || wb.SheetNames.length === 0) {
    throw new Error('El archivo no contiene hojas de cálculo legibles.');
  }

  const sheetsMeta = wb.SheetNames.map(name => {
    const matrix = sheetToMatrix(wb.Sheets[name]);
    const nonEmptyCount = matrix.filter(r => !isRowEmpty(r)).length;
    return { name, rowCount: matrix.length, nonEmptyCount, matrix };
  });

  const nonEmptySheets = sheetsMeta.filter(s => s.nonEmptyCount > 1);
  if (nonEmptySheets.length === 0) {
    throw new Error('Todas las hojas del archivo están vacías.');
  }

  const selectedSheetName = options.sheetName && wb.SheetNames.includes(options.sheetName)
    ? options.sheetName
    : nonEmptySheets[0].name;

  const primarySheet = sheetsMeta.find(s => s.name === selectedSheetName);
  const destino = options.destino && DESTINATION_SCHEMAS[options.destino]
    ? options.destino
    : detectBestDestination(primarySheet.matrix);

  const autoHeader = detectHeaderRow(primarySheet.matrix, destino);
  const headerRowIndex = options.headerRow !== undefined && options.headerRow !== null && options.headerRow !== ''
    ? Math.max(0, Number(options.headerRow) - 1)
    : autoHeader.headerRowIndex;

  const headerRowArr = primarySheet.matrix[headerRowIndex] || [];
  const headers = extractHeadersFromRow(headerRowArr);
  const { mapping, details: mappingDetails } = autoMapColumns(headers, destino, options.mapping || null);

  // Vista cruda de las primeras 12 filas para permitir ajuste manual de fila encabezado en UI
  const rawTopRows = primarySheet.matrix.slice(0, 12).map((row, idx) => ({
    rowNumber: idx + 1,
    cells: (row || []).slice(0, 12).map(c => (c === null || c === undefined ? '' : String(c)))
  }));

  const sheetsToProcess = options.consolidateAllSheets
    ? nonEmptySheets
    : [primarySheet];

  const reglas = getReglasRRHH();
  const fillDown = Boolean(options.fillDown);
  const duplicatePolicy = options.duplicatePolicy || 'overwrite';
  const autoCreateEmployees = options.autoCreateEmployees !== false;
  const overrides = options.overrides || {};

  const validRows = [];
  const invalidRows = [];
  const warnings = [];
  let skippedNoiseRows = 0;
  let totalCandidateRows = 0;

  // Para detectar duplicados internos dentro del mismo archivo/lote
  const seenKeysInBatch = new Map();
  const dbExistingAsistencia = new Set();
  if (destino === 'RRHH_ASISTENCIA') {
    const existingRows = db.prepare(`
      SELECT UPPER(e.legajo) || '|' || a.fecha AS k
      FROM asistencia a JOIN empleados e ON a.empleado_id = e.id
    `).all();
    for (const r of existingRows) dbExistingAsistencia.add(r.k);
  }

  for (const sheetInfo of sheetsToProcess) {
    const sheetHeaderIdx = sheetInfo.name === selectedSheetName
      ? headerRowIndex
      : detectHeaderRow(sheetInfo.matrix, destino).headerRowIndex;

    const sheetHeaders = extractHeadersFromRow(sheetInfo.matrix[sheetHeaderIdx] || []);
    const sheetMapping = sheetInfo.name === selectedSheetName
      ? mapping
      : autoMapColumns(sheetHeaders, destino, options.mapping ? null : null).mapping;

    // Si el usuario proveyó mapeo manual, reutilizar las coincidencias por nombre de columna en otras hojas
    if (sheetInfo.name !== selectedSheetName && options.mapping) {
      for (const h of sheetHeaders) {
        if (options.mapping[h]) sheetMapping[h] = options.mapping[h];
      }
    }

    const carry = { fecha: null, sector: null, legajo: null, linea: null };

    for (let rIdx = sheetHeaderIdx + 1; rIdx < sheetInfo.matrix.length; rIdx++) {
      const rowArr = sheetInfo.matrix[rIdx];
      if (isSummaryOrNoiseRow(rowArr)) {
        skippedNoiseRows++;
        continue;
      }

      totalCandidateRows++;
      const rowNumber = rIdx + 1;
      const rowKey = `${sheetInfo.name}::${rowNumber}`;
      const { obj: baseObj, rawObj } = getCanonicalObject(sheetHeaders, rowArr, sheetMapping);
      const obj = overrides[rowKey] ? { ...baseObj, ...overrides[rowKey] } : baseObj;

      if (fillDown) {
        if (!obj.fecha && carry.fecha) obj.fecha = carry.fecha;
        if (!obj.sector && carry.sector) obj.sector = carry.sector;
        if (!obj.legajo && carry.legajo) obj.legajo = carry.legajo;
        if (!obj.linea && carry.linea) obj.linea = carry.linea;
      }

      const rowErrors = [];
      const rowWarnings = [];
      let parsedRecord = null;

      if (destino === 'RRHH_ASISTENCIA') {
        const legajo = obj.legajo !== null && obj.legajo !== undefined ? String(obj.legajo).trim().toUpperCase() : '';
        const apellidoNombre = obj.apellido_nombre ? String(obj.apellido_nombre).trim() : '';
        const fecha = parseFlexibleDate(obj.fecha);
        const sector = obj.sector ? String(obj.sector).trim() : sheetInfo.name;
        const obs = obj.observaciones ? String(obj.observaciones).trim() : '';
        const entrada = parseTimeHHMM(obj.hora_entrada);
        const salida = parseTimeHHMM(obj.hora_salida);
        const turno = normalizeTurno(obj.turno, entrada);
        const estadoDia = normalizeEstadoDia(obj.estado_dia, obs);

        let hsNorm = parseFlexibleNumber(obj.horas_normales, { asHours: true });
        let hs50 = parseFlexibleNumber(obj.horas_extra_50, { asHours: true }) ?? 0;
        let hs100 = parseFlexibleNumber(obj.horas_extra_100, { asHours: true }) ?? 0;
        let hsNoc = parseFlexibleNumber(obj.horas_nocturnas, { asHours: true });
        const tardanza = Math.max(0, Math.round(parseFlexibleNumber(obj.tardanza_min) ?? 0));

        // Inferir horas desde fichadas Entrada/Salida cuando el Excel no trae columna de horas
        if ((hsNorm === null || hsNorm === 0) && entrada && salida && ['PRESENTE', 'FERIADO_TRABAJADO'].includes(estadoDia)) {
          const calc = computeHoursFromTimes(entrada, salida);
          if (calc) {
            const std = Number(reglas.jornada_diaria_hs || 8);
            hsNorm = Math.min(calc.totalHours, std);
            if (calc.totalHours > std && hs50 === 0 && hs100 === 0) {
              hs50 = Math.round((calc.totalHours - std) * 100) / 100;
            }
            if (hsNoc === null) hsNoc = calc.nightHours;
          }
        }

        if (hsNorm === null) {
          hsNorm = ['PRESENTE', 'FERIADO_TRABAJADO'].includes(estadoDia) ? Number(reglas.jornada_diaria_hs || 8) : 0;
        }
        if (hsNoc === null) {
          hsNoc = (turno === 'Noche' && hsNorm > 0) ? Math.min(hsNorm, 7) : 0;
        }

        // Si el estado es ausencia/licencia/franco, no debería tener horas trabajadas positivas salvo aviso
        if (['AUSENTE_INJUSTIFICADO', 'AUSENTE_JUSTIFICADO', 'LICENCIA_MEDICA', 'ART', 'VACACIONES', 'FRANCO', 'SUSPENSION'].includes(estadoDia)) {
          if (hsNorm > 0) {
            rowWarnings.push(`Estado ${estadoDia} con ${hsNorm} hs declaradas: se normaliza a 0 hs trabajadas.`);
            hsNorm = 0;
            hs50 = 0;
            hs100 = 0;
            hsNoc = 0;
          }
        }

        if (!legajo && !apellidoNombre) {
          rowErrors.push('Falta identificar al empleado (Legajo o Apellido y Nombre).');
        }
        if (!fecha) {
          rowErrors.push(`Fecha inválida o ausente ('${obj.fecha ?? ''}').`);
        }
        if (hsNorm < 0 || hs50 < 0 || hs100 < 0 || hsNoc < 0) {
          rowErrors.push('Se detectaron horas negativas.');
        }
        const totalHorasDia = hsNorm + hs50 + hs100;
        const topeDiario = Number(reglas.tope_diario_hs || 12);
        if (totalHorasDia > topeDiario + 4) {
          rowErrors.push(`Total diario (${totalHorasDia} hs) excede límite operativo máximo (${topeDiario + 4} hs).`);
        } else if (totalHorasDia > topeDiario) {
          rowWarnings.push(`Jornada extendida (${totalHorasDia} hs > tope de ${topeDiario} hs).`);
        }

        const empMatch = legajo ? getEmpleadoByLegajo(legajo) : getEmpleadoByNombre(apellidoNombre);
        const resolvedLegajo = empMatch ? empMatch.legajo : legajo;

        if (!empMatch) {
          if (autoCreateEmployees && resolvedLegajo) {
            rowWarnings.push(`Legajo '${resolvedLegajo}' no existe en padrón: se creará automáticamente al confirmar.`);
          } else if (!autoCreateEmployees) {
            rowErrors.push(`Legajo '${resolvedLegajo || apellidoNombre}' no existe en padrón de personal.`);
          } else {
            rowErrors.push('No se encontró el empleado en padrón y falta el número de Legajo para darlo de alta.');
          }
        }

        if (resolvedLegajo && fecha) {
          const dupKey = `${resolvedLegajo.toUpperCase()}|${fecha}`;
          if (seenKeysInBatch.has(dupKey)) {
            const prev = seenKeysInBatch.get(dupKey);
            if (duplicatePolicy === 'error') {
              rowErrors.push(`Registro duplicado en el archivo (ya visto en ${prev}).`);
            } else {
              rowWarnings.push(`Duplicado dentro del archivo (ya visto en ${prev}) — política: ${duplicatePolicy === 'skip' ? 'se omitirá' : 'se sobrescribirá'}.`);
            }
          } else {
            seenKeysInBatch.set(dupKey, `${sheetInfo.name} F.${rowNumber}`);
            if (dbExistingAsistencia.has(dupKey)) {
              if (duplicatePolicy === 'error') {
                rowErrors.push(`Ya existe registro en base de datos para ${resolvedLegajo} el ${fecha}.`);
              } else {
                rowWarnings.push(`Registro ya existente en base de datos — política: ${duplicatePolicy === 'skip' ? 'se omitirá' : 'se actualizará'}.`);
              }
            }
          }
        }

        if (fecha) carry.fecha = fecha;
        if (sector) carry.sector = sector;
        if (resolvedLegajo) carry.legajo = resolvedLegajo;

        parsedRecord = {
          rowKey,
          hoja: sheetInfo.name,
          fila: rowNumber,
          legajo: resolvedLegajo,
          apellido_nombre: apellidoNombre || (empMatch ? empMatch.apellido_nombre : ''),
          sector,
          fecha,
          turno,
          estado_dia: estadoDia,
          hora_entrada: entrada,
          hora_salida: salida,
          horas_normales: hsNorm,
          horas_extra_50: hs50,
          horas_extra_100: hs100,
          horas_nocturnas: hsNoc,
          tardanza_min: tardanza,
          es_feriado: estadoDia === 'FERIADO_TRABAJADO' ? 1 : 0,
          observaciones: obs
        };
      } else if (destino === 'RRHH_PERSONAL') {
        const legajo = obj.legajo !== null && obj.legajo !== undefined ? String(obj.legajo).trim().toUpperCase() : '';
        const apellidoNombre = obj.apellido_nombre ? String(obj.apellido_nombre).trim() : '';
        const sector = obj.sector ? String(obj.sector).trim() : '';
        const valorHora = parseFlexibleNumber(obj.valor_hora) ?? 0;
        const sueldoBasico = parseFlexibleNumber(obj.sueldo_basico) ?? 0;
        const fechaIngreso = parseFlexibleDate(obj.fecha_ingreso) || new Date().toISOString().slice(0, 10);
        const modalidad = normalizeModalidad(obj.modalidad_pago, sueldoBasico, valorHora);

        if (!legajo) rowErrors.push('Legajo obligatorio ausente.');
        if (!apellidoNombre) rowErrors.push('Apellido y Nombre obligatorio ausente.');
        if (!sector) rowErrors.push('Sector obligatorio ausente.');
        if (valorHora < 0 || sueldoBasico < 0) rowErrors.push('Remuneración negativa inválida.');
        if (valorHora === 0 && sueldoBasico === 0) {
          rowWarnings.push('Sin valor hora ni sueldo básico cargado (se guardará en $0).');
        }

        if (sector) carry.sector = sector;

        parsedRecord = {
          rowKey,
          hoja: sheetInfo.name,
          fila: rowNumber,
          legajo,
          cuil: obj.cuil ? String(obj.cuil).trim() : '',
          apellido_nombre: apellidoNombre,
          sector,
          puesto: obj.puesto ? String(obj.puesto).trim() : 'Operario',
          categoria: obj.categoria ? String(obj.categoria).trim() : 'Cat. B',
          convenio: obj.convenio ? String(obj.convenio).trim() : 'General',
          turno_habitual: normalizeTurno(obj.turno_habitual),
          fecha_ingreso: fechaIngreso,
          modalidad_pago: modalidad,
          valor_hora: valorHora,
          sueldo_basico: sueldoBasico,
          estado_actual: normalizeEstadoEmpleado(obj.estado_actual),
          obra_social: obj.obra_social ? String(obj.obra_social).trim() : '',
          observaciones: obj.observaciones ? String(obj.observaciones).trim() : ''
        };
      } else if (destino === 'RRHH_NOVEDADES') {
        const legajo = obj.legajo !== null && obj.legajo !== undefined ? String(obj.legajo).trim().toUpperCase() : '';
        const conceptoStr = obj.concepto_codigo ? String(obj.concepto_codigo).trim() : '';
        const monto = parseFlexibleNumber(obj.monto_manual);
        const cantidad = parseFlexibleNumber(obj.cantidad) ?? 1;
        const periodo = obj.periodo ? String(obj.periodo).trim().slice(0, 7) : new Date().toISOString().slice(0, 7);

        const emp = legajo ? getEmpleadoByLegajo(legajo) : null;
        if (!emp) rowErrors.push(`Legajo '${legajo}' no encontrado en padrón.`);
        if (!conceptoStr) rowErrors.push('Falta código o nombre del concepto/ítem.');
        if (monto === null || monto < 0) rowErrors.push(`Importe inválido ('${obj.monto_manual ?? ''}').`);

        parsedRecord = {
          rowKey,
          hoja: sheetInfo.name,
          fila: rowNumber,
          legajo,
          empleado_id: emp ? emp.id : null,
          apellido_nombre: emp ? emp.apellido_nombre : (obj.apellido_nombre || ''),
          periodo,
          concepto_codigo: conceptoStr,
          cantidad,
          monto_manual: monto ?? 0,
          observaciones: obj.observaciones ? String(obj.observaciones).trim() : ''
        };
      } else if (destino === 'PRODUCCION') {
        const fecha = parseFlexibleDate(obj.fecha);
        const turno = normalizeTurno(obj.turno);
        const linea = obj.linea ? String(obj.linea).trim() : '';
        const producto = obj.producto ? String(obj.producto).trim() : '';
        const cantProd = parseFlexibleNumber(obj.cantidad_producida);
        const cantDef = parseFlexibleNumber(obj.cantidad_defectuosa);
        const operario = obj.operario ? String(obj.operario).trim() : '';

        if (!fecha) rowErrors.push(`Fecha inválida o ausente ('${obj.fecha ?? ''}').`);
        if (!linea) rowErrors.push('Línea obligatoria no especificada.');
        if (!producto) rowErrors.push('Producto obligatorio no especificado.');
        if (cantProd === null || !Number.isInteger(cantProd) || cantProd < 0) {
          rowErrors.push(`Cantidad producida inválida ('${obj.cantidad_producida ?? ''}').`);
        }
        if (cantDef === null || !Number.isInteger(cantDef) || cantDef < 0) {
          rowErrors.push(`Cantidad defectuosa inválida ('${obj.cantidad_defectuosa ?? ''}').`);
        } else if (cantProd !== null && cantDef > cantProd) {
          rowErrors.push(`Defectuosas (${cantDef}) exceden a las producidas (${cantProd}).`);
        }
        if (!operario) rowErrors.push('Operario responsable no especificado.');

        if (fecha) carry.fecha = fecha;
        if (linea) carry.linea = linea;

        parsedRecord = {
          rowKey,
          hoja: sheetInfo.name,
          fila: rowNumber,
          fecha,
          turno,
          linea,
          producto,
          cantidad_producida: cantProd,
          cantidad_defectuosa: cantDef,
          operario
        };
      }

      if (rowErrors.length > 0) {
        invalidRows.push({
          rowKey,
          hoja: sheetInfo.name,
          fila: rowNumber,
          errores: rowErrors,
          datosOriginales: rawObj,
          datosParseados: parsedRecord
        });
      } else {
        if (rowWarnings.length > 0) {
          warnings.push({
            rowKey,
            hoja: sheetInfo.name,
            fila: rowNumber,
            mensajes: rowWarnings,
            resumen: parsedRecord.legajo || parsedRecord.producto || `Fila ${rowNumber}`
          });
        }
        validRows.push(parsedRecord);
      }
    }
  }

  return {
    destino,
    destinoLabel: DESTINATION_SCHEMAS[destino].label,
    schemaFields: DESTINATION_SCHEMAS[destino].fields.map(f => ({
      key: f.key,
      label: f.label,
      required: f.required
    })),
    sheets: sheetsMeta.map(s => ({ name: s.name, rowCount: s.rowCount, nonEmptyCount: s.nonEmptyCount })),
    selectedSheet: selectedSheetName,
    headerRow: headerRowIndex + 1,
    autoDetectedHeaderRow: autoHeader.headerRowIndex + 1,
    headers,
    mapping,
    mappingDetails,
    rawTopRows,
    summary: {
      totalFilas: totalCandidateRows,
      validas: validRows.length,
      rechazadas: invalidRows.length,
      advertencias: warnings.length,
      filasRuidoOmitidas: skippedNoiseRows,
      hojasProcesadas: sheetsToProcess.map(s => s.name)
    },
    validRows,
    invalidRows,
    warnings
  };
}

module.exports = {
  DESTINATION_SCHEMAS,
  analyzeWorkbook,
  parseFlexibleDate,
  parseFlexibleNumber,
  normalizeEstadoDia,
  normalizeTurno,
  computeHoursFromTimes
};
