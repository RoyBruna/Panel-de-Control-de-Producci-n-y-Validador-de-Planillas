const path = require('path');
const fs = require('fs');

let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (e) {
  try {
    DatabaseSync = require('better-sqlite3');
  } catch (err) {
    throw new Error('SQLite driver not found. Node.js >= 22.5.0 with node:sqlite or better-sqlite3 is required.');
  }
}

const dbDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const dbPath = path.join(dbDir, 'produccion.db');
const db = new DatabaseSync(dbPath);

db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

const DEFAULT_REGLAS_RRHH = {
  jornada_diaria_hs: 8,
  horas_mensual_base: 200,
  tope_diario_hs: 12,
  alerta_he_mensual_hs: 30,
  tolerancia_tardanza_min: 10,
  multiplicador_he_50: 1.5,
  multiplicador_he_100: 2.0,
  recargo_nocturno_pct: 13.33,
  presentismo_pct: 8.33,
  max_injustificadas_presentismo: 1,
  max_tardanzas_min_presentismo: 45,
  antiguedad_pct_anio: 1.0,
  contribuciones_patronales_pct: 24.0
};

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lineas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre TEXT UNIQUE NOT NULL COLLATE NOCASE
    );

    CREATE TABLE IF NOT EXISTS productos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre TEXT UNIQUE NOT NULL COLLATE NOCASE
    );

    CREATE TABLE IF NOT EXISTS produccion (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fecha TEXT NOT NULL,
      turno TEXT NOT NULL,
      linea_id INTEGER NOT NULL REFERENCES lineas(id),
      producto_id INTEGER NOT NULL REFERENCES productos(id),
      cantidad_producida INTEGER NOT NULL,
      cantidad_defectuosa INTEGER NOT NULL,
      operario TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_produccion_fecha ON produccion(fecha);
    CREATE INDEX IF NOT EXISTS idx_produccion_linea ON produccion(linea_id);
    CREATE INDEX IF NOT EXISTS idx_produccion_producto ON produccion(producto_id);

    CREATE TABLE IF NOT EXISTS empleados (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      legajo TEXT UNIQUE NOT NULL COLLATE NOCASE,
      cuil TEXT DEFAULT '',
      apellido_nombre TEXT NOT NULL,
      sector TEXT NOT NULL,
      puesto TEXT DEFAULT 'Operario',
      categoria TEXT DEFAULT 'Cat. B',
      convenio TEXT DEFAULT 'General',
      turno_habitual TEXT DEFAULT 'Mañana',
      fecha_ingreso TEXT NOT NULL,
      modalidad_pago TEXT NOT NULL DEFAULT 'HORA',
      valor_hora REAL NOT NULL DEFAULT 0,
      sueldo_basico REAL NOT NULL DEFAULT 0,
      estado_actual TEXT NOT NULL DEFAULT 'ACTIVO',
      obra_social TEXT DEFAULT '',
      observaciones TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_empleados_sector ON empleados(sector);
    CREATE INDEX IF NOT EXISTS idx_empleados_estado ON empleados(estado_actual);

    CREATE TABLE IF NOT EXISTS asistencia (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      empleado_id INTEGER NOT NULL REFERENCES empleados(id) ON DELETE CASCADE,
      fecha TEXT NOT NULL,
      turno TEXT NOT NULL DEFAULT 'Mañana',
      estado_dia TEXT NOT NULL DEFAULT 'PRESENTE',
      hora_entrada TEXT DEFAULT '',
      hora_salida TEXT DEFAULT '',
      horas_normales REAL NOT NULL DEFAULT 0,
      horas_extra_50 REAL NOT NULL DEFAULT 0,
      horas_extra_100 REAL NOT NULL DEFAULT 0,
      horas_nocturnas REAL NOT NULL DEFAULT 0,
      tardanza_min INTEGER NOT NULL DEFAULT 0,
      es_feriado INTEGER NOT NULL DEFAULT 0,
      origen TEXT NOT NULL DEFAULT 'MANUAL',
      archivo_origen TEXT DEFAULT '',
      observaciones TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(empleado_id, fecha)
    );

    CREATE INDEX IF NOT EXISTS idx_asistencia_fecha ON asistencia(fecha);
    CREATE INDEX IF NOT EXISTS idx_asistencia_empleado ON asistencia(empleado_id);
    CREATE INDEX IF NOT EXISTS idx_asistencia_estado ON asistencia(estado_dia);

    CREATE TABLE IF NOT EXISTS novedades_medicas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      empleado_id INTEGER NOT NULL REFERENCES empleados(id) ON DELETE CASCADE,
      tipo TEXT NOT NULL,
      fecha_inicio TEXT NOT NULL,
      fecha_fin TEXT NOT NULL,
      dias_totales INTEGER NOT NULL DEFAULT 1,
      diagnostico_resumen TEXT DEFAULT '',
      entidad_medica TEXT DEFAULT '',
      nro_siniestro_certificado TEXT DEFAULT '',
      certificado_entregado INTEGER NOT NULL DEFAULT 0,
      apto_reintegro TEXT NOT NULL DEFAULT 'PENDIENTE',
      estado TEXT NOT NULL DEFAULT 'VIGENTE',
      impacta_presentismo INTEGER NOT NULL DEFAULT 0,
      observaciones TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_medicas_empleado ON novedades_medicas(empleado_id);
    CREATE INDEX IF NOT EXISTS idx_medicas_estado ON novedades_medicas(estado);

    CREATE TABLE IF NOT EXISTS conceptos_pago (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      codigo TEXT UNIQUE NOT NULL COLLATE NOCASE,
      nombre TEXT NOT NULL,
      tipo TEXT NOT NULL,
      forma_calculo TEXT NOT NULL,
      valor REAL NOT NULL DEFAULT 0,
      aplica_condicion TEXT NOT NULL DEFAULT 'SIEMPRE',
      activo INTEGER NOT NULL DEFAULT 1,
      descripcion TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS novedades_pago (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      empleado_id INTEGER NOT NULL REFERENCES empleados(id) ON DELETE CASCADE,
      periodo TEXT NOT NULL,
      concepto_id INTEGER NOT NULL REFERENCES conceptos_pago(id) ON DELETE CASCADE,
      cantidad REAL NOT NULL DEFAULT 1,
      monto_manual REAL,
      observaciones TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_nov_pago_periodo ON novedades_pago(periodo);
    CREATE INDEX IF NOT EXISTS idx_nov_pago_emp ON novedades_pago(empleado_id);

    CREATE TABLE IF NOT EXISTS reglas_rrhh (
      clave TEXT PRIMARY KEY,
      valor TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS perfiles_mapeo (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre TEXT UNIQUE NOT NULL COLLATE NOCASE,
      destino TEXT NOT NULL,
      config_json TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS historial_importaciones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      archivo TEXT NOT NULL,
      destino TEXT NOT NULL,
      hojas_procesadas TEXT DEFAULT '',
      fila_encabezado INTEGER DEFAULT 1,
      total_filas INTEGER NOT NULL DEFAULT 0,
      insertadas INTEGER NOT NULL DEFAULT 0,
      actualizadas INTEGER NOT NULL DEFAULT 0,
      rechazadas INTEGER NOT NULL DEFAULT 0,
      advertencias INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS usuarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL COLLATE NOCASE,
      nombre_completo TEXT NOT NULL,
      rol TEXT NOT NULL DEFAULT 'RRHH',
      password_hash TEXT NOT NULL,
      activo INTEGER NOT NULL DEFAULT 1,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      last_login_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sesiones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT UNIQUE NOT NULL,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      csrf_token TEXT NOT NULL,
      ip TEXT DEFAULT '',
      user_agent TEXT DEFAULT '',
      expires_at TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_sesiones_token ON sesiones(token_hash);
    CREATE INDEX IF NOT EXISTS idx_sesiones_usuario ON sesiones(usuario_id);

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario TEXT NOT NULL DEFAULT 'anon',
      rol TEXT DEFAULT '',
      accion TEXT NOT NULL,
      detalle TEXT DEFAULT '',
      ip TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
  `);
}

initSchema();

function runInTransaction(fn) {
  db.exec('BEGIN TRANSACTION;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK;'); } catch (_) {}
    throw err;
  }
}

/* ==================== MÓDULO PRODUCCIÓN ==================== */

const stmtGetLinea = db.prepare('SELECT id FROM lineas WHERE nombre = ?');
const stmtInsertLinea = db.prepare('INSERT INTO lineas (nombre) VALUES (?)');

function getOrCreateLinea(nombre) {
  const clean = nombre.trim();
  const existing = stmtGetLinea.get(clean);
  if (existing) return existing.id;
  const res = stmtInsertLinea.run(clean);
  return Number(res.lastInsertRowid);
}

const stmtGetProducto = db.prepare('SELECT id FROM productos WHERE nombre = ?');
const stmtInsertProducto = db.prepare('INSERT INTO productos (nombre) VALUES (?)');

function getOrCreateProducto(nombre) {
  const clean = nombre.trim();
  const existing = stmtGetProducto.get(clean);
  if (existing) return existing.id;
  const res = stmtInsertProducto.run(clean);
  return Number(res.lastInsertRowid);
}

const stmtInsertProduccion = db.prepare(`
  INSERT INTO produccion (fecha, turno, linea_id, producto_id, cantidad_producida, cantidad_defectuosa, operario)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);

function insertBatch(records) {
  if (!records || records.length === 0) return 0;
  return runInTransaction(() => {
    for (const r of records) {
      const lineaId = getOrCreateLinea(r.linea);
      const productoId = getOrCreateProducto(r.producto);
      stmtInsertProduccion.run(
        r.fecha,
        r.turno,
        lineaId,
        productoId,
        r.cantidad_producida,
        r.cantidad_defectuosa,
        r.operario
      );
    }
    return records.length;
  });
}

function buildWhereClause({ desde, hasta, linea }) {
  const conditions = [];
  const params = [];
  if (desde) {
    conditions.push('p.fecha >= ?');
    params.push(desde);
  }
  if (hasta) {
    conditions.push('p.fecha <= ?');
    params.push(hasta);
  }
  if (linea) {
    conditions.push('l.nombre = ?');
    params.push(linea);
  }
  const whereStr = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereStr, params };
}

function getMetricas(filtros = {}) {
  const { whereStr, params } = buildWhereClause(filtros);

  const totales = db.prepare(`
    SELECT
      COALESCE(SUM(p.cantidad_producida), 0) AS total_producido,
      COALESCE(SUM(p.cantidad_defectuosa), 0) AS total_defectuoso,
      COUNT(p.id) AS total_registros
    FROM produccion p
    JOIN lineas l ON p.linea_id = l.id
    JOIN productos pr ON p.producto_id = pr.id
    ${whereStr}
  `).get(...params);

  const totalProducido = Number(totales.total_producido);
  const totalDefectuoso = Number(totales.total_defectuoso);
  const pctDefectuoso = totalProducido > 0 ? ((totalDefectuoso / totalProducido) * 100).toFixed(2) : '0.00';

  const topProductos = db.prepare(`
    SELECT
      pr.nombre AS producto,
      SUM(p.cantidad_producida) AS total_producido,
      SUM(p.cantidad_defectuosa) AS total_defectuoso
    FROM produccion p
    JOIN lineas l ON p.linea_id = l.id
    JOIN productos pr ON p.producto_id = pr.id
    ${whereStr}
    GROUP BY pr.id, pr.nombre
    ORDER BY total_producido DESC
    LIMIT 3
  `).all(...params).map(row => ({
    producto: row.producto,
    total_producido: Number(row.total_producido),
    total_defectuoso: Number(row.total_defectuoso),
    pct_defectuoso: row.total_producido > 0 ? ((row.total_defectuoso / row.total_producido) * 100).toFixed(2) : '0.00'
  }));

  const porTurno = db.prepare(`
    SELECT
      p.turno,
      SUM(p.cantidad_producida) AS total_producido,
      SUM(p.cantidad_defectuosa) AS total_defectuoso
    FROM produccion p
    JOIN lineas l ON p.linea_id = l.id
    JOIN productos pr ON p.producto_id = pr.id
    ${whereStr}
    GROUP BY p.turno
    ORDER BY total_producido DESC
  `).all(...params).map(row => ({
    turno: row.turno,
    total_producido: Number(row.total_producido),
    total_defectuoso: Number(row.total_defectuoso),
    pct_defectuoso: row.total_producido > 0 ? ((row.total_defectuoso / row.total_producido) * 100).toFixed(2) : '0.00'
  }));

  const serieTemporal = db.prepare(`
    SELECT
      p.fecha,
      SUM(p.cantidad_producida) AS total_producido,
      SUM(p.cantidad_defectuosa) AS total_defectuoso
    FROM produccion p
    JOIN lineas l ON p.linea_id = l.id
    JOIN productos pr ON p.producto_id = pr.id
    ${whereStr}
    GROUP BY p.fecha
    ORDER BY p.fecha ASC
  `).all(...params).map(row => ({
    fecha: row.fecha,
    total_producido: Number(row.total_producido),
    total_defectuoso: Number(row.total_defectuoso)
  }));

  return {
    total_producido: totalProducido,
    total_defectuoso: totalDefectuoso,
    porcentaje_defectuoso: Number(pctDefectuoso),
    total_registros: Number(totales.total_registros),
    top_productos: topProductos,
    produccion_por_turno: porTurno,
    serie_temporal: serieTemporal
  };
}

function getDetalle(filtros = {}, limit = 200) {
  const { whereStr, params } = buildWhereClause(filtros);
  return db.prepare(`
    SELECT
      p.id, p.fecha, p.turno,
      l.nombre AS linea, pr.nombre AS producto,
      p.cantidad_producida, p.cantidad_defectuosa, p.operario
    FROM produccion p
    JOIN lineas l ON p.linea_id = l.id
    JOIN productos pr ON p.producto_id = pr.id
    ${whereStr}
    ORDER BY p.fecha DESC, p.id DESC
    LIMIT ?
  `).all(...params, limit);
}

function getAllDetalleForExport(filtros = {}) {
  const { whereStr, params } = buildWhereClause(filtros);
  return db.prepare(`
    SELECT
      p.id, p.fecha, p.turno,
      l.nombre AS linea, pr.nombre AS producto,
      p.cantidad_producida, p.cantidad_defectuosa,
      CASE WHEN p.cantidad_producida > 0
        THEN ROUND((CAST(p.cantidad_defectuosa AS FLOAT) / p.cantidad_producida) * 100, 2)
        ELSE 0 END AS pct_defectuoso,
      p.operario
    FROM produccion p
    JOIN lineas l ON p.linea_id = l.id
    JOIN productos pr ON p.producto_id = pr.id
    ${whereStr}
    ORDER BY p.fecha DESC, p.id ASC
  `).all(...params);
}

function getLineas() {
  return db.prepare('SELECT DISTINCT nombre FROM lineas ORDER BY nombre ASC').all().map(r => r.nombre);
}

/* ==================== MÓDULO RRHH — EMPLEADOS ==================== */

function listEmpleados(filtros = {}) {
  const conds = [];
  const params = [];
  if (filtros.q) {
    conds.push('(legajo LIKE ? OR apellido_nombre LIKE ? OR cuil LIKE ? OR puesto LIKE ?)');
    const like = `%${filtros.q.trim()}%`;
    params.push(like, like, like, like);
  }
  if (filtros.sector) {
    conds.push('sector = ?');
    params.push(filtros.sector);
  }
  if (filtros.estado) {
    conds.push('estado_actual = ?');
    params.push(filtros.estado);
  }
  if (filtros.turno) {
    conds.push('turno_habitual = ?');
    params.push(filtros.turno);
  }
  if (filtros.modalidad) {
    conds.push('modalidad_pago = ?');
    params.push(filtros.modalidad);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  return db.prepare(`SELECT * FROM empleados ${where} ORDER BY legajo ASC`).all(...params);
}

function getEmpleadoById(id) {
  return db.prepare('SELECT * FROM empleados WHERE id = ?').get(Number(id)) || null;
}

function getEmpleadoByLegajo(legajo) {
  if (!legajo) return null;
  return db.prepare('SELECT * FROM empleados WHERE legajo = ? COLLATE NOCASE').get(String(legajo).trim()) || null;
}

function getEmpleadoByNombre(nombre) {
  if (!nombre) return null;
  return db.prepare('SELECT * FROM empleados WHERE apellido_nombre = ? COLLATE NOCASE').get(String(nombre).trim()) || null;
}

function getSectores() {
  return db.prepare("SELECT DISTINCT sector FROM empleados WHERE sector != '' ORDER BY sector ASC").all().map(r => r.sector);
}

function createEmpleado(data) {
  const res = db.prepare(`
    INSERT INTO empleados (
      legajo, cuil, apellido_nombre, sector, puesto, categoria, convenio,
      turno_habitual, fecha_ingreso, modalidad_pago, valor_hora, sueldo_basico,
      estado_actual, obra_social, observaciones
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    String(data.legajo).trim().toUpperCase(),
    String(data.cuil || '').trim(),
    String(data.apellido_nombre).trim(),
    String(data.sector || 'Sin Asignar').trim(),
    String(data.puesto || 'Operario').trim(),
    String(data.categoria || 'Cat. B').trim(),
    String(data.convenio || 'General').trim(),
    String(data.turno_habitual || 'Mañana').trim(),
    String(data.fecha_ingreso || new Date().toISOString().slice(0, 10)).trim(),
    String(data.modalidad_pago || 'HORA').toUpperCase(),
    Number(data.valor_hora || 0),
    Number(data.sueldo_basico || 0),
    String(data.estado_actual || 'ACTIVO').toUpperCase(),
    String(data.obra_social || '').trim(),
    String(data.observaciones || '').trim()
  );
  return getEmpleadoById(Number(res.lastInsertRowid));
}

function updateEmpleado(id, data) {
  const existing = getEmpleadoById(id);
  if (!existing) return null;
  db.prepare(`
    UPDATE empleados SET
      legajo = ?, cuil = ?, apellido_nombre = ?, sector = ?, puesto = ?,
      categoria = ?, convenio = ?, turno_habitual = ?, fecha_ingreso = ?,
      modalidad_pago = ?, valor_hora = ?, sueldo_basico = ?, estado_actual = ?,
      obra_social = ?, observaciones = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(
    String(data.legajo ?? existing.legajo).trim().toUpperCase(),
    String(data.cuil ?? existing.cuil).trim(),
    String(data.apellido_nombre ?? existing.apellido_nombre).trim(),
    String(data.sector ?? existing.sector).trim(),
    String(data.puesto ?? existing.puesto).trim(),
    String(data.categoria ?? existing.categoria).trim(),
    String(data.convenio ?? existing.convenio).trim(),
    String(data.turno_habitual ?? existing.turno_habitual).trim(),
    String(data.fecha_ingreso ?? existing.fecha_ingreso).trim(),
    String(data.modalidad_pago ?? existing.modalidad_pago).toUpperCase(),
    Number(data.valor_hora ?? existing.valor_hora),
    Number(data.sueldo_basico ?? existing.sueldo_basico),
    String(data.estado_actual ?? existing.estado_actual).toUpperCase(),
    String(data.obra_social ?? existing.obra_social).trim(),
    String(data.observaciones ?? existing.observaciones).trim(),
    Number(id)
  );
  return getEmpleadoById(id);
}

function deleteEmpleado(id) {
  const res = db.prepare('DELETE FROM empleados WHERE id = ?').run(Number(id));
  return Number(res.changes) > 0;
}

function upsertEmpleadosBatch(records, mode = 'upsert') {
  let insertadas = 0;
  let actualizadas = 0;
  let omitidas = 0;
  runInTransaction(() => {
    for (const r of records) {
      const existing = getEmpleadoByLegajo(r.legajo);
      if (existing) {
        if (mode === 'skip') {
          omitidas++;
          continue;
        }
        updateEmpleado(existing.id, {
          ...existing,
          ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined && v !== null && v !== ''))
        });
        actualizadas++;
      } else {
        createEmpleado(r);
        insertadas++;
      }
    }
  });
  return { insertadas, actualizadas, omitidas };
}

/* ==================== MÓDULO RRHH — ASISTENCIA Y TURNOS ==================== */

function listAsistencia(filtros = {}) {
  const conds = [];
  const params = [];
  if (filtros.periodo) {
    conds.push('a.fecha LIKE ?');
    params.push(`${filtros.periodo}%`);
  }
  if (filtros.desde) {
    conds.push('a.fecha >= ?');
    params.push(filtros.desde);
  }
  if (filtros.hasta) {
    conds.push('a.fecha <= ?');
    params.push(filtros.hasta);
  }
  if (filtros.sector) {
    conds.push('e.sector = ?');
    params.push(filtros.sector);
  }
  if (filtros.turno) {
    conds.push('a.turno = ?');
    params.push(filtros.turno);
  }
  if (filtros.estado_dia) {
    conds.push('a.estado_dia = ?');
    params.push(filtros.estado_dia);
  }
  if (filtros.empleado_id) {
    conds.push('a.empleado_id = ?');
    params.push(Number(filtros.empleado_id));
  }
  if (filtros.q) {
    conds.push('(e.legajo LIKE ? OR e.apellido_nombre LIKE ? OR a.observaciones LIKE ?)');
    const like = `%${filtros.q.trim()}%`;
    params.push(like, like, like);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const limit = Number(filtros.limit || 500);
  return db.prepare(`
    SELECT
      a.*,
      e.legajo, e.apellido_nombre, e.sector, e.puesto, e.modalidad_pago
    FROM asistencia a
    JOIN empleados e ON a.empleado_id = e.id
    ${where}
    ORDER BY a.fecha DESC, e.legajo ASC
    LIMIT ?
  `).all(...params, limit);
}

function upsertAsistenciaRow(data) {
  const existing = db.prepare('SELECT id FROM asistencia WHERE empleado_id = ? AND fecha = ?')
    .get(Number(data.empleado_id), String(data.fecha));

  if (existing) {
    db.prepare(`
      UPDATE asistencia SET
        turno = ?, estado_dia = ?, hora_entrada = ?, hora_salida = ?,
        horas_normales = ?, horas_extra_50 = ?, horas_extra_100 = ?,
        horas_nocturnas = ?, tardanza_min = ?, es_feriado = ?,
        origen = ?, archivo_origen = ?, observaciones = ?
      WHERE id = ?
    `).run(
      data.turno || 'Mañana',
      data.estado_dia || 'PRESENTE',
      data.hora_entrada || '',
      data.hora_salida || '',
      Number(data.horas_normales || 0),
      Number(data.horas_extra_50 || 0),
      Number(data.horas_extra_100 || 0),
      Number(data.horas_nocturnas || 0),
      Number(data.tardanza_min || 0),
      data.es_feriado ? 1 : 0,
      data.origen || 'MANUAL',
      data.archivo_origen || '',
      data.observaciones || '',
      existing.id
    );
    return { action: 'updated', id: existing.id };
  }

  const res = db.prepare(`
    INSERT INTO asistencia (
      empleado_id, fecha, turno, estado_dia, hora_entrada, hora_salida,
      horas_normales, horas_extra_50, horas_extra_100, horas_nocturnas,
      tardanza_min, es_feriado, origen, archivo_origen, observaciones
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    Number(data.empleado_id),
    String(data.fecha),
    data.turno || 'Mañana',
    data.estado_dia || 'PRESENTE',
    data.hora_entrada || '',
    data.hora_salida || '',
    Number(data.horas_normales || 0),
    Number(data.horas_extra_50 || 0),
    Number(data.horas_extra_100 || 0),
    Number(data.horas_nocturnas || 0),
    Number(data.tardanza_min || 0),
    data.es_feriado ? 1 : 0,
    data.origen || 'MANUAL',
    data.archivo_origen || '',
    data.observaciones || ''
  );
  return { action: 'inserted', id: Number(res.lastInsertRowid) };
}

function deleteAsistencia(id) {
  const res = db.prepare('DELETE FROM asistencia WHERE id = ?').run(Number(id));
  return Number(res.changes) > 0;
}

// Inserción atómica de asistencia con auto-alta opcional de legajos desconocidos
function insertAsistenciaBatch(records, options = {}) {
  const duplicatePolicy = options.duplicatePolicy || 'overwrite';
  const autoCreateEmployees = options.autoCreateEmployees !== false;
  const archivoOrigen = options.archivoOrigen || '';

  let insertadas = 0;
  let actualizadas = 0;
  let omitidas = 0;
  let empleadosCreados = 0;

  runInTransaction(() => {
    for (const r of records) {
      let emp = getEmpleadoByLegajo(r.legajo);
      if (!emp && r.apellido_nombre) {
        emp = getEmpleadoByNombre(r.apellido_nombre);
      }
      if (!emp) {
        if (!autoCreateEmployees) {
          omitidas++;
          continue;
        }
        const legajoClean = (r.legajo || `AUT-${Math.floor(1000 + Math.random() * 9000)}`).toUpperCase();
        emp = createEmpleado({
          legajo: legajoClean,
          apellido_nombre: r.apellido_nombre || `Operario ${legajoClean}`,
          sector: r.sector || 'Planta - Sin Asignar',
          puesto: r.puesto || 'Operario',
          turno_habitual: r.turno || 'Mañana',
          modalidad_pago: 'HORA',
          valor_hora: 6800,
          estado_actual: 'ACTIVO',
          observaciones: 'Alta automática desde importación Excel'
        });
        empleadosCreados++;
      }

      const existing = db.prepare('SELECT id FROM asistencia WHERE empleado_id = ? AND fecha = ?')
        .get(emp.id, r.fecha);

      if (existing && duplicatePolicy === 'skip') {
        omitidas++;
        continue;
      }

      const res = upsertAsistenciaRow({
        ...r,
        empleado_id: emp.id,
        origen: 'EXCEL',
        archivo_origen: archivoOrigen
      });

      if (res.action === 'updated') actualizadas++;
      else insertadas++;
    }
  });

  return { insertadas, actualizadas, omitidas, empleadosCreados };
}

/* ==================== MÓDULO RRHH — NOVEDADES MÉDICAS, ART Y LICENCIAS ==================== */

function listNovedadesMedicas(filtros = {}) {
  const conds = [];
  const params = [];
  if (filtros.estado) {
    conds.push('m.estado = ?');
    params.push(filtros.estado);
  }
  if (filtros.tipo) {
    conds.push('m.tipo = ?');
    params.push(filtros.tipo);
  }
  if (filtros.sector) {
    conds.push('e.sector = ?');
    params.push(filtros.sector);
  }
  if (filtros.empleado_id) {
    conds.push('m.empleado_id = ?');
    params.push(Number(filtros.empleado_id));
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  return db.prepare(`
    SELECT m.*, e.legajo, e.apellido_nombre, e.sector, e.puesto, e.estado_actual AS estado_empleado
    FROM novedades_medicas m
    JOIN empleados e ON m.empleado_id = e.id
    ${where}
    ORDER BY CASE m.estado WHEN 'PENDIENTE_CERTIFICADO' THEN 1 WHEN 'VIGENTE' THEN 2 ELSE 3 END, m.fecha_fin ASC
  `).all(...params);
}

function diffDaysInclusive(startIso, endIso) {
  const s = new Date(`${startIso}T00:00:00Z`);
  const e = new Date(`${endIso}T00:00:00Z`);
  if (isNaN(s) || isNaN(e) || e < s) return 1;
  return Math.round((e - s) / 86400000) + 1;
}

function mapTipoMedicoToEstado(tipo) {
  if (tipo === 'ART_ACCIDENTE' || tipo === 'ART_IN_ITINERE') return 'ART';
  if (tipo === 'VACACIONES') return 'VACACIONES';
  return 'LICENCIA_MEDICA';
}

function syncEmpleadoEstadoFromMedicas(empleadoId) {
  const active = db.prepare(`
    SELECT tipo FROM novedades_medicas
    WHERE empleado_id = ? AND estado IN ('VIGENTE', 'PENDIENTE_CERTIFICADO')
    ORDER BY fecha_fin DESC LIMIT 1
  `).get(Number(empleadoId));

  const newStatus = active ? mapTipoMedicoToEstado(active.tipo) : 'ACTIVO';
  db.prepare('UPDATE empleados SET estado_actual = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(newStatus, Number(empleadoId));
}

function populateAsistenciaFromLicencia(empleadoId, tipo, startIso, endIso, observaciones) {
  const estadoDia = mapTipoMedicoToEstado(tipo);
  const emp = getEmpleadoById(empleadoId);
  const turno = emp ? emp.turno_habitual : 'Mañana';
  const cur = new Date(`${startIso}T00:00:00Z`);
  const end = new Date(`${endIso}T00:00:00Z`);
  let guard = 0;
  while (cur <= end && guard < 62) {
    const dayOfWeek = cur.getUTCDay();
    const iso = cur.toISOString().slice(0, 10);
    if (dayOfWeek !== 0) {
      upsertAsistenciaRow({
        empleado_id: empleadoId,
        fecha: iso,
        turno,
        estado_dia: estadoDia,
        horas_normales: 0,
        horas_extra_50: 0,
        horas_extra_100: 0,
        horas_nocturnas: 0,
        tardanza_min: 0,
        origen: 'MANUAL',
        observaciones: observaciones || `Generado por ${tipo}`
      });
    }
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard++;
  }
}

function createNovedadMedica(data) {
  return runInTransaction(() => {
    const dias = diffDaysInclusive(data.fecha_inicio, data.fecha_fin);
    const certEntregado = data.certificado_entregado ? 1 : 0;
    const estado = data.estado || (certEntregado ? 'VIGENTE' : 'PENDIENTE_CERTIFICADO');

    const res = db.prepare(`
      INSERT INTO novedades_medicas (
        empleado_id, tipo, fecha_inicio, fecha_fin, dias_totales,
        diagnostico_resumen, entidad_medica, nro_siniestro_certificado,
        certificado_entregado, apto_reintegro, estado, impacta_presentismo, observaciones
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      Number(data.empleado_id),
      String(data.tipo),
      String(data.fecha_inicio),
      String(data.fecha_fin),
      dias,
      String(data.diagnostico_resumen || '').trim(),
      String(data.entidad_medica || '').trim(),
      String(data.nro_siniestro_certificado || '').trim(),
      certEntregado,
      String(data.apto_reintegro || 'PENDIENTE'),
      estado,
      data.impacta_presentismo ? 1 : 0,
      String(data.observaciones || '').trim()
    );

    syncEmpleadoEstadoFromMedicas(data.empleado_id);
    if (data.poblar_asistencia) {
      populateAsistenciaFromLicencia(
        data.empleado_id,
        data.tipo,
        data.fecha_inicio,
        data.fecha_fin,
        data.diagnostico_resumen || data.observaciones
      );
    }

    return db.prepare('SELECT * FROM novedades_medicas WHERE id = ?').get(Number(res.lastInsertRowid));
  });
}

function updateNovedadMedica(id, data) {
  const existing = db.prepare('SELECT * FROM novedades_medicas WHERE id = ?').get(Number(id));
  if (!existing) return null;

  return runInTransaction(() => {
    const fechaInicio = data.fecha_inicio ?? existing.fecha_inicio;
    const fechaFin = data.fecha_fin ?? existing.fecha_fin;
    const dias = diffDaysInclusive(fechaInicio, fechaFin);
    const certEntregado = data.certificado_entregado !== undefined
      ? (data.certificado_entregado ? 1 : 0)
      : existing.certificado_entregado;

    db.prepare(`
      UPDATE novedades_medicas SET
        tipo = ?, fecha_inicio = ?, fecha_fin = ?, dias_totales = ?,
        diagnostico_resumen = ?, entidad_medica = ?, nro_siniestro_certificado = ?,
        certificado_entregado = ?, apto_reintegro = ?, estado = ?,
        impacta_presentismo = ?, observaciones = ?
      WHERE id = ?
    `).run(
      String(data.tipo ?? existing.tipo),
      String(fechaInicio),
      String(fechaFin),
      dias,
      String(data.diagnostico_resumen ?? existing.diagnostico_resumen),
      String(data.entidad_medica ?? existing.entidad_medica),
      String(data.nro_siniestro_certificado ?? existing.nro_siniestro_certificado),
      certEntregado,
      String(data.apto_reintegro ?? existing.apto_reintegro),
      String(data.estado ?? existing.estado),
      data.impacta_presentismo !== undefined ? (data.impacta_presentismo ? 1 : 0) : existing.impacta_presentismo,
      String(data.observaciones ?? existing.observaciones),
      Number(id)
    );

    syncEmpleadoEstadoFromMedicas(existing.empleado_id);
    return db.prepare('SELECT * FROM novedades_medicas WHERE id = ?').get(Number(id));
  });
}

function deleteNovedadMedica(id) {
  const existing = db.prepare('SELECT empleado_id FROM novedades_medicas WHERE id = ?').get(Number(id));
  if (!existing) return false;
  return runInTransaction(() => {
    db.prepare('DELETE FROM novedades_medicas WHERE id = ?').run(Number(id));
    syncEmpleadoEstadoFromMedicas(existing.empleado_id);
    return true;
  });
}

/* ==================== CONCEPTOS, NOVEDADES DE PAGO Y REGLAS ==================== */

function listConceptos() {
  return db.prepare('SELECT * FROM conceptos_pago ORDER BY codigo ASC').all();
}

function createConcepto(data) {
  const res = db.prepare(`
    INSERT INTO conceptos_pago (codigo, nombre, tipo, forma_calculo, valor, aplica_condicion, activo, descripcion)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    String(data.codigo).trim().toUpperCase(),
    String(data.nombre).trim(),
    String(data.tipo),
    String(data.forma_calculo),
    Number(data.valor || 0),
    String(data.aplica_condicion || 'SIEMPRE'),
    data.activo === false ? 0 : 1,
    String(data.descripcion || '').trim()
  );
  return db.prepare('SELECT * FROM conceptos_pago WHERE id = ?').get(Number(res.lastInsertRowid));
}

function updateConcepto(id, data) {
  const existing = db.prepare('SELECT * FROM conceptos_pago WHERE id = ?').get(Number(id));
  if (!existing) return null;
  db.prepare(`
    UPDATE conceptos_pago SET
      codigo = ?, nombre = ?, tipo = ?, forma_calculo = ?,
      valor = ?, aplica_condicion = ?, activo = ?, descripcion = ?
    WHERE id = ?
  `).run(
    String(data.codigo ?? existing.codigo).trim().toUpperCase(),
    String(data.nombre ?? existing.nombre).trim(),
    String(data.tipo ?? existing.tipo),
    String(data.forma_calculo ?? existing.forma_calculo),
    Number(data.valor ?? existing.valor),
    String(data.aplica_condicion ?? existing.aplica_condicion),
    data.activo !== undefined ? (data.activo ? 1 : 0) : existing.activo,
    String(data.descripcion ?? existing.descripcion).trim(),
    Number(id)
  );
  return db.prepare('SELECT * FROM conceptos_pago WHERE id = ?').get(Number(id));
}

function deleteConcepto(id) {
  const res = db.prepare('DELETE FROM conceptos_pago WHERE id = ?').run(Number(id));
  return Number(res.changes) > 0;
}

function listNovedadesPago(filtros = {}) {
  const conds = [];
  const params = [];
  if (filtros.periodo) {
    conds.push('np.periodo = ?');
    params.push(filtros.periodo);
  }
  if (filtros.empleado_id) {
    conds.push('np.empleado_id = ?');
    params.push(Number(filtros.empleado_id));
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  return db.prepare(`
    SELECT
      np.*,
      e.legajo, e.apellido_nombre, e.sector,
      c.codigo AS concepto_codigo, c.nombre AS concepto_nombre, c.tipo AS concepto_tipo
    FROM novedades_pago np
    JOIN empleados e ON np.empleado_id = e.id
    JOIN conceptos_pago c ON np.concepto_id = c.id
    ${where}
    ORDER BY np.id DESC
  `).all(...params);
}

function createNovedadPago(data) {
  const res = db.prepare(`
    INSERT INTO novedades_pago (empleado_id, periodo, concepto_id, cantidad, monto_manual, observaciones)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    Number(data.empleado_id),
    String(data.periodo),
    Number(data.concepto_id),
    Number(data.cantidad ?? 1),
    data.monto_manual !== undefined && data.monto_manual !== '' && data.monto_manual !== null ? Number(data.monto_manual) : null,
    String(data.observaciones || '').trim()
  );
  return db.prepare('SELECT * FROM novedades_pago WHERE id = ?').get(Number(res.lastInsertRowid));
}

function deleteNovedadPago(id) {
  const res = db.prepare('DELETE FROM novedades_pago WHERE id = ?').run(Number(id));
  return Number(res.changes) > 0;
}

function getReglasRRHH() {
  const rows = db.prepare('SELECT clave, valor FROM reglas_rrhh').all();
  const result = { ...DEFAULT_REGLAS_RRHH };
  for (const r of rows) {
    const num = Number(r.valor);
    result[r.clave] = Number.isNaN(num) ? r.valor : num;
  }
  return result;
}

function updateReglasRRHH(updates) {
  const stmt = db.prepare('INSERT INTO reglas_rrhh (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor');
  runInTransaction(() => {
    for (const [k, v] of Object.entries(updates)) {
      if (k in DEFAULT_REGLAS_RRHH) {
        stmt.run(k, String(v));
      }
    }
  });
  return getReglasRRHH();
}

/* ==================== PERFILES DE MAPEO & HISTORIAL ==================== */

function listPerfilesMapeo(destino) {
  const rows = destino
    ? db.prepare('SELECT * FROM perfiles_mapeo WHERE destino = ? ORDER BY nombre ASC').all(destino)
    : db.prepare('SELECT * FROM perfiles_mapeo ORDER BY nombre ASC').all();
  return rows.map(r => ({ ...r, config: JSON.parse(r.config_json) }));
}

function savePerfilMapeo(nombre, destino, config) {
  db.prepare(`
    INSERT INTO perfiles_mapeo (nombre, destino, config_json)
    VALUES (?, ?, ?)
    ON CONFLICT(nombre) DO UPDATE SET destino = excluded.destino, config_json = excluded.config_json
  `).run(String(nombre).trim(), String(destino), JSON.stringify(config));
  const row = db.prepare('SELECT * FROM perfiles_mapeo WHERE nombre = ? COLLATE NOCASE').get(String(nombre).trim());
  return { ...row, config: JSON.parse(row.config_json) };
}

function deletePerfilMapeo(id) {
  const res = db.prepare('DELETE FROM perfiles_mapeo WHERE id = ?').run(Number(id));
  return Number(res.changes) > 0;
}

function logImportacion(info) {
  db.prepare(`
    INSERT INTO historial_importaciones (
      archivo, destino, hojas_procesadas, fila_encabezado,
      total_filas, insertadas, actualizadas, rechazadas, advertencias
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    String(info.archivo || 'planilla.xlsx'),
    String(info.destino || 'RRHH_ASISTENCIA'),
    String(info.hojas_procesadas || ''),
    Number(info.fila_encabezado || 1),
    Number(info.total_filas || 0),
    Number(info.insertadas || 0),
    Number(info.actualizadas || 0),
    Number(info.rechazadas || 0),
    Number(info.advertencias || 0)
  );
}

function listHistorialImportaciones(limit = 25) {
  return db.prepare('SELECT * FROM historial_importaciones ORDER BY id DESC LIMIT ?').all(Number(limit));
}

function getAvailablePeriods() {
  const rows = db.prepare(`
    SELECT DISTINCT substr(fecha, 1, 7) AS periodo FROM asistencia
    UNION
    SELECT DISTINCT periodo FROM novedades_pago
    ORDER BY periodo DESC
  `).all();
  return rows.map(r => r.periodo).filter(Boolean);
}

/* ==================== SEGURIDAD: USUARIOS, SESIONES Y AUDITORÍA ==================== */

function getUsuarioByUsername(username) {
  if (!username) return null;
  return db.prepare('SELECT * FROM usuarios WHERE username = ? COLLATE NOCASE').get(String(username).trim()) || null;
}

function getUsuarioById(id) {
  return db.prepare('SELECT * FROM usuarios WHERE id = ?').get(Number(id)) || null;
}

function listUsuarios() {
  return db.prepare(`
    SELECT id, username, nombre_completo, rol, activo, failed_attempts, locked_until, last_login_at, created_at
    FROM usuarios
    ORDER BY CASE rol WHEN 'ADMIN' THEN 1 WHEN 'RRHH' THEN 2 ELSE 3 END, username ASC
  `).all();
}

function createUsuario({ username, nombre_completo, rol, password_hash }) {
  const res = db.prepare(`
    INSERT INTO usuarios (username, nombre_completo, rol, password_hash, activo)
    VALUES (?, ?, ?, ?, 1)
  `).run(
    String(username).trim().toLowerCase(),
    String(nombre_completo).trim(),
    String(rol).toUpperCase(),
    String(password_hash)
  );
  return db.prepare(`
    SELECT id, username, nombre_completo, rol, activo, failed_attempts, locked_until, last_login_at, created_at
    FROM usuarios WHERE id = ?
  `).get(Number(res.lastInsertRowid));
}

function updateUsuario(id, data) {
  const existing = getUsuarioById(id);
  if (!existing) return null;
  db.prepare(`
    UPDATE usuarios SET
      nombre_completo = ?,
      rol = ?,
      password_hash = ?,
      activo = ?,
      failed_attempts = ?,
      locked_until = ?
    WHERE id = ?
  `).run(
    data.nombre_completo !== undefined ? String(data.nombre_completo).trim() : existing.nombre_completo,
    data.rol !== undefined ? String(data.rol).toUpperCase() : existing.rol,
    data.password_hash !== undefined ? String(data.password_hash) : existing.password_hash,
    data.activo !== undefined ? (data.activo ? 1 : 0) : existing.activo,
    data.failed_attempts !== undefined ? Number(data.failed_attempts) : existing.failed_attempts,
    data.locked_until !== undefined ? data.locked_until : existing.locked_until,
    Number(id)
  );
  return db.prepare(`
    SELECT id, username, nombre_completo, rol, activo, failed_attempts, locked_until, last_login_at, created_at
    FROM usuarios WHERE id = ?
  `).get(Number(id));
}

function recordFailedLogin(id, maxAttempts = 5, lockMinutes = 15) {
  const existing = getUsuarioById(id);
  if (!existing) return { attempts: 0, locked: false };
  const nextAttempts = Number(existing.failed_attempts || 0) + 1;
  const shouldLock = nextAttempts >= maxAttempts;
  const lockedUntil = shouldLock ? new Date(Date.now() + lockMinutes * 60 * 1000).toISOString() : null;
  db.prepare('UPDATE usuarios SET failed_attempts = ?, locked_until = ? WHERE id = ?')
    .run(nextAttempts, lockedUntil, Number(id));
  return { attempts: nextAttempts, locked: shouldLock, locked_until: lockedUntil };
}

function recordSuccessfulLogin(id) {
  db.prepare('UPDATE usuarios SET failed_attempts = 0, locked_until = NULL, last_login_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(Number(id));
}

function createSession({ token_hash, usuario_id, csrf_token, ip, user_agent, expires_at }) {
  db.prepare(`
    INSERT INTO sesiones (token_hash, usuario_id, csrf_token, ip, user_agent, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    String(token_hash),
    Number(usuario_id),
    String(csrf_token),
    String(ip || ''),
    String(user_agent || ''),
    String(expires_at)
  );
}

function getSessionByTokenHash(tokenHash) {
  if (!tokenHash) return null;
  return db.prepare(`
    SELECT
      s.id AS session_id,
      s.token_hash,
      s.csrf_token,
      s.expires_at,
      u.id AS usuario_id,
      u.username,
      u.nombre_completo,
      u.rol,
      u.activo
    FROM sesiones s
    JOIN usuarios u ON s.usuario_id = u.id
    WHERE s.token_hash = ?
  `).get(String(tokenHash)) || null;
}

function deleteSessionByTokenHash(tokenHash) {
  if (!tokenHash) return;
  db.prepare('DELETE FROM sesiones WHERE token_hash = ?').run(String(tokenHash));
}

function deleteSessionsByUsuario(usuarioId, exceptTokenHash = null) {
  if (exceptTokenHash) {
    db.prepare('DELETE FROM sesiones WHERE usuario_id = ? AND token_hash != ?')
      .run(Number(usuarioId), String(exceptTokenHash));
  } else {
    db.prepare('DELETE FROM sesiones WHERE usuario_id = ?').run(Number(usuarioId));
  }
}

function purgeExpiredSessions() {
  db.prepare('DELETE FROM sesiones WHERE expires_at <= ?').run(new Date().toISOString());
}

function writeAuditLog({ usuario = 'anon', rol = '', accion, detalle = '', ip = '' }) {
  try {
    db.prepare(`
      INSERT INTO audit_log (usuario, rol, accion, detalle, ip)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      String(usuario || 'anon').slice(0, 80),
      String(rol || '').slice(0, 30),
      String(accion || 'EVENT').slice(0, 60),
      String(detalle || '').slice(0, 400),
      String(ip || '').slice(0, 64)
    );
  } catch (_) {}
}

function listAuditLog(limit = 80) {
  const safeLimit = Math.min(Math.max(Number(limit) || 80, 1), 300);
  return db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(safeLimit);
}

module.exports = {
  db,
  DEFAULT_REGLAS_RRHH,
  runInTransaction,
  insertBatch,
  getMetricas,
  getDetalle,
  getAllDetalleForExport,
  getLineas,
  listEmpleados,
  getEmpleadoById,
  getEmpleadoByLegajo,
  getEmpleadoByNombre,
  getSectores,
  createEmpleado,
  updateEmpleado,
  deleteEmpleado,
  upsertEmpleadosBatch,
  listAsistencia,
  upsertAsistenciaRow,
  deleteAsistencia,
  insertAsistenciaBatch,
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
  listPerfilesMapeo,
  savePerfilMapeo,
  deletePerfilMapeo,
  logImportacion,
  listHistorialImportaciones,
  getAvailablePeriods,
  getUsuarioByUsername,
  getUsuarioById,
  listUsuarios,
  createUsuario,
  updateUsuario,
  recordFailedLogin,
  recordSuccessfulLogin,
  createSession,
  getSessionByTokenHash,
  deleteSessionByTokenHash,
  deleteSessionsByUsuario,
  purgeExpiredSessions,
  writeAuditLog,
  listAuditLog
};
