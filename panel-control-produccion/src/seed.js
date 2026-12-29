const {
  db,
  DEFAULT_REGLAS_RRHH,
  runInTransaction,
  insertBatch,
  createEmpleado,
  upsertAsistenciaRow,
  createNovedadMedica,
  createConcepto,
  createNovedadPago,
  updateReglasRRHH,
  savePerfilMapeo,
  logImportacion,
  getEmpleadoByLegajo,
  listConceptos,
  writeAuditLog,
  createUsuario
} = require('./db');
const { hashPassword } = require('./services/authService');

function pad2(n) {
  return String(n).padStart(2, '0');
}

function getCurrentMonthInfo() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const periodo = `${year}-${pad2(month)}`;
  return { year, month, periodo };
}

function isoDate(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

// Inicializa datos operativos y de RRHH realistas cuando la base está vacía (ideal para Render efímero)
function seedIfEmpty() {
  const { year, month, periodo } = getCurrentMonthInfo();

  // 1. Reglas de cálculo por defecto
  const reglasCount = db.prepare('SELECT COUNT(*) AS c FROM reglas_rrhh').get().c;
  if (reglasCount === 0) {
    updateReglasRRHH(DEFAULT_REGLAS_RRHH);
  }

  // 2. Catálogo base de conceptos/ítems de liquidación
  const conceptosCount = db.prepare('SELECT COUNT(*) AS c FROM conceptos_pago').get().c;
  if (conceptosCount === 0) {
    const conceptosBase = [
      { codigo: '100', nombre: 'Horas Normales / Sueldo Básico', tipo: 'HABER_REMUNERATIVO', forma_calculo: 'AUTO_HORAS', valor: 1, aplica_condicion: 'SIEMPRE', descripcion: 'Liquidación base según modalidad (jornalizado o mensualizado).' },
      { codigo: '110', nombre: 'Horas Extras al 50%', tipo: 'HABER_REMUNERATIVO', forma_calculo: 'AUTO_HORAS', valor: 1.5, aplica_condicion: 'SIEMPRE', descripcion: 'Recargo legal del 50% en días hábiles.' },
      { codigo: '120', nombre: 'Horas Extras al 100%', tipo: 'HABER_REMUNERATIVO', forma_calculo: 'AUTO_HORAS', valor: 2.0, aplica_condicion: 'SIEMPRE', descripcion: 'Recargo del 100% (sábados desde 13 hs, domingos y feriados).' },
      { codigo: '130', nombre: 'Adicional Nocturnidad (Art. 200 LCT)', tipo: 'HABER_REMUNERATIVO', forma_calculo: 'AUTO_HORAS', valor: 13.33, aplica_condicion: 'SOLO_NOCTURNO', descripcion: 'Recargo de 8 minutos adicionales por hora trabajada entre 21:00 y 06:00.' },
      { codigo: '140', nombre: 'Adicional Feriado Trabajado', tipo: 'HABER_REMUNERATIVO', forma_calculo: 'AUTO_HORAS', valor: 1.0, aplica_condicion: 'SIEMPRE', descripcion: 'Jornada adicional por prestación de tareas en feriado nacional.' },
      { codigo: '150', nombre: 'Antigüedad (% por año)', tipo: 'HABER_REMUNERATIVO', forma_calculo: 'PORCENTAJE_BASICO', valor: 1.0, aplica_condicion: 'SIEMPRE', descripcion: 'Calculado automáticamente sobre años de servicio desde fecha de ingreso.' },
      { codigo: '160', nombre: 'Adicional Presentismo y Puntualidad', tipo: 'HABER_REMUNERATIVO', forma_calculo: 'PORCENTAJE_BASICO', valor: 8.33, aplica_condicion: 'SIN_INJUSTIFICADAS', descripcion: 'Se percibe si no supera el tope de ausencias injustificadas ni tardanzas.' },
      { codigo: '170', nombre: 'Premio Producción / Seguridad', tipo: 'HABER_REMUNERATIVO', forma_calculo: 'MANUAL', valor: 0, aplica_condicion: 'MANUAL', descripcion: 'Bono discrecional por cumplimiento de objetivos y cero incidentes.' },
      { codigo: '200', nombre: 'Viáticos y Comida por Turno', tipo: 'HABER_NO_REMUNERATIVO', forma_calculo: 'POR_DIA_TRABAJADO', valor: 8500, aplica_condicion: 'SIEMPRE', descripcion: 'Reintegro diario no remunerativo por jornada efectivamente trabajada.' },
      { codigo: '210', nombre: 'Adicional Zona / Operación Campo', tipo: 'HABER_NO_REMUNERATIVO', forma_calculo: 'MANUAL', valor: 95000, aplica_condicion: 'MANUAL', descripcion: 'Compensación por tareas en planta distante o yacimiento.' },
      { codigo: '300', nombre: 'Jubilación (SIPA)', tipo: 'DEDUCCION', forma_calculo: 'PORCENTAJE_BRUTO', valor: 11.0, aplica_condicion: 'SIEMPRE', descripcion: 'Aporte personal previsional obligatorio.' },
      { codigo: '310', nombre: 'Ley 19.032 (PAMI)', tipo: 'DEDUCCION', forma_calculo: 'PORCENTAJE_BRUTO', valor: 3.0, aplica_condicion: 'SIEMPRE', descripcion: 'Aporte al INSSJP.' },
      { codigo: '320', nombre: 'Obra Social', tipo: 'DEDUCCION', forma_calculo: 'PORCENTAJE_BRUTO', valor: 3.0, aplica_condicion: 'SIEMPRE', descripcion: 'Aporte personal de cobertura médica.' },
      { codigo: '330', nombre: 'Cuota Sindical', tipo: 'DEDUCCION', forma_calculo: 'PORCENTAJE_BRUTO', valor: 2.0, aplica_condicion: 'SIEMPRE', descripcion: 'Retención sindical según convenio colectivo.' },
      { codigo: '340', nombre: 'Adelanto de Sueldo / Préstamo', tipo: 'DEDUCCION', forma_calculo: 'MANUAL', valor: 0, aplica_condicion: 'MANUAL', descripcion: 'Descuento por anticipos otorgados durante el mes.' },
      { codigo: '350', nombre: 'Descuento Inasistencias y Tardanzas', tipo: 'DEDUCCION', forma_calculo: 'AUTO_HORAS', valor: 1, aplica_condicion: 'SIEMPRE', descripcion: 'Deducción proporcional por ausencias injustificadas y demoras excedidas.' }
    ];
    runInTransaction(() => {
      for (const c of conceptosBase) createConcepto(c);
    });
  }

  // 3. Padrón inicial de personal, asistencia, novedades médicas y pagos
  const empCount = db.prepare('SELECT COUNT(*) AS c FROM empleados').get().c;
  if (empCount === 0) {
    const empleadosIniciales = [
      { legajo: 'OP-101', cuil: '20-34821904-5', apellido_nombre: 'Pérez, Gabriel', sector: 'Planta - Línea 1', puesto: 'Operario Calificado', categoria: 'Cat. A', convenio: 'Alimentación', turno_habitual: 'Mañana', fecha_ingreso: '2019-04-15', modalidad_pago: 'HORA', valor_hora: 7400, sueldo_basico: 0, estado_actual: 'ACTIVO', obra_social: 'OSPIA' },
      { legajo: 'OP-102', cuil: '27-36119482-3', apellido_nombre: 'López, Mariana', sector: 'Planta - Línea 1', puesto: 'Operaria de Línea', categoria: 'Cat. B', convenio: 'Alimentación', turno_habitual: 'Tarde', fecha_ingreso: '2021-08-01', modalidad_pago: 'HORA', valor_hora: 6900, sueldo_basico: 0, estado_actual: 'ACTIVO', obra_social: 'OSPIA' },
      { legajo: 'OP-103', cuil: '20-32904115-8', apellido_nombre: 'Gómez, Carlos Alberto', sector: 'Planta - Línea 2', puesto: 'Oficial Maquinista', categoria: 'Cat. A', convenio: 'UOM', turno_habitual: 'Noche', fecha_ingreso: '2018-02-10', modalidad_pago: 'HORA', valor_hora: 8200, sueldo_basico: 0, estado_actual: 'ACTIVO', obra_social: 'OSUOMRA' },
      { legajo: 'OP-104', cuil: '20-38442019-1', apellido_nombre: 'Rossi, Facundo', sector: 'Planta - Línea 3', puesto: 'Operario de Calidad', categoria: 'Cat. B', convenio: 'Alimentación', turno_habitual: 'Mañana', fecha_ingreso: '2022-05-20', modalidad_pago: 'HORA', valor_hora: 7100, sueldo_basico: 0, estado_actual: 'ACTIVO', obra_social: 'OSPIA' },
      { legajo: 'OP-105', cuil: '27-35771029-9', apellido_nombre: 'Medina, Andrea', sector: 'Planta - Línea 3', puesto: 'Operaria Calificada', categoria: 'Cat. A', convenio: 'Alimentación', turno_habitual: 'Tarde', fecha_ingreso: '2020-03-11', modalidad_pago: 'HORA', valor_hora: 7400, sueldo_basico: 0, estado_actual: 'ACTIVO', obra_social: 'OSPIA' },
      { legajo: 'OP-106', cuil: '20-31558320-4', apellido_nombre: 'Díaz, Hernán', sector: 'Planta - Línea 2', puesto: 'Operario Paletizado', categoria: 'Cat. C', convenio: 'Alimentación', turno_habitual: 'Noche', fecha_ingreso: '2023-09-04', modalidad_pago: 'HORA', valor_hora: 6500, sueldo_basico: 0, estado_actual: 'LICENCIA_MEDICA', obra_social: 'OSPIA' },
      { legajo: 'LOG-201', cuil: '20-33219844-6', apellido_nombre: 'Silva, Martín', sector: 'Logística y Despacho', puesto: 'Autoelevadorista', categoria: 'Cat. A', convenio: 'Camioneros', turno_habitual: 'Mañana', fecha_ingreso: '2017-11-01', modalidad_pago: 'HORA', valor_hora: 8600, sueldo_basico: 0, estado_actual: 'ACTIVO', obra_social: 'OSCHOCA' },
      { legajo: 'LOG-202', cuil: '27-37901234-2', apellido_nombre: 'Castro, Elena', sector: 'Logística y Despacho', puesto: 'Control de Stock', categoria: 'Cat. B', convenio: 'Comercio', turno_habitual: 'Tarde', fecha_ingreso: '2022-01-17', modalidad_pago: 'MENSUAL', valor_hora: 0, sueldo_basico: 1380000, estado_actual: 'ACTIVO', obra_social: 'OSECAC' },
      { legajo: 'LOG-203', cuil: '20-39481203-7', apellido_nombre: 'Morales, Hugo', sector: 'Logística y Despacho', puesto: 'Operario de Carga', categoria: 'Cat. C', convenio: 'Camioneros', turno_habitual: 'Rotativo', fecha_ingreso: '2024-02-05', modalidad_pago: 'HORA', valor_hora: 7200, sueldo_basico: 0, estado_actual: 'ART', obra_social: 'OSCHOCA' },
      { legajo: 'MNT-301', cuil: '20-29841220-3', apellido_nombre: 'Navarro, Joaquín', sector: 'Mantenimiento Industrial', puesto: 'Técnico Electromecánico', categoria: 'Oficial Múltiple', convenio: 'UOM', turno_habitual: 'Rotativo', fecha_ingreso: '2016-06-01', modalidad_pago: 'HORA', valor_hora: 9600, sueldo_basico: 0, estado_actual: 'ACTIVO', obra_social: 'OSUOMRA' },
      { legajo: 'MNT-302', cuil: '20-34112987-0', apellido_nombre: 'Ferreyra, Ignacio', sector: 'Mantenimiento Industrial', puesto: 'Instrumentista PLC', categoria: 'Oficial Múltiple', convenio: 'UOM', turno_habitual: 'Mañana', fecha_ingreso: '2020-10-12', modalidad_pago: 'MENSUAL', valor_hora: 0, sueldo_basico: 1850000, estado_actual: 'ACTIVO', obra_social: 'OSDE 210' },
      { legajo: 'MNT-303', cuil: '20-36982110-5', apellido_nombre: 'Duarte, Pablo', sector: 'Mantenimiento Industrial', puesto: 'Mecánico de Planta', categoria: 'Cat. A', convenio: 'UOM', turno_habitual: 'Tarde', fecha_ingreso: '2021-04-19', modalidad_pago: 'HORA', valor_hora: 8900, sueldo_basico: 0, estado_actual: 'VACACIONES', obra_social: 'OSUOMRA' },
      { legajo: 'ADM-401', cuil: '27-33449012-1', apellido_nombre: 'Gómez, Laura Beatriz', sector: 'Administración Técnica', puesto: 'Analista de RRHH', categoria: 'Fuera de Convenio', convenio: 'Comercio', turno_habitual: 'Mañana', fecha_ingreso: '2019-09-02', modalidad_pago: 'MENSUAL', valor_hora: 0, sueldo_basico: 1620000, estado_actual: 'ACTIVO', obra_social: 'Swiss Medical' },
      { legajo: 'ADM-402', cuil: '20-35112098-4', apellido_nombre: 'Méndez, Carlos', sector: 'Administración Técnica', puesto: 'Supervisor de Turno', categoria: 'Fuera de Convenio', convenio: 'Fuera de Convenio', turno_habitual: 'Rotativo', fecha_ingreso: '2018-07-09', modalidad_pago: 'MENSUAL', valor_hora: 0, sueldo_basico: 1980000, estado_actual: 'ACTIVO', obra_social: 'OSDE 210' }
    ];

    const createdMap = {};
    runInTransaction(() => {
      for (const e of empleadosIniciales) {
        const created = createEmpleado(e);
        createdMap[created.legajo] = created;
      }
    });

    // Generar asistencia realista para los primeros 16 días hábiles del mes actual
    const workingDays = [];
    for (let d = 1; d <= 21; d++) {
      const dt = new Date(Date.UTC(year, month - 1, d));
      if (dt.getUTCMonth() !== month - 1) break;
      const dow = dt.getUTCDay();
      if (dow !== 0) {
        workingDays.push({ day: d, dow, iso: isoDate(year, month, d) });
      }
    }

    runInTransaction(() => {
      for (const emp of Object.values(createdMap)) {
        for (const wd of workingDays) {
          const isSat = wd.dow === 6;
          const isFeriado = wd.day === 8;

          // Casos médicos / ART / vacaciones se poblan abajo de forma coherente
          if (emp.legajo === 'LOG-203' && wd.day >= 6 && wd.day <= 18) continue;
          if (emp.legajo === 'OP-106' && wd.day >= 10 && wd.day <= 17) continue;
          if (emp.legajo === 'MNT-303' && wd.day >= 7 && wd.day <= 20) continue;

          // Sábado: sólo algunos hacen horas extra al 100%
          if (isSat) {
            if (['OP-101', 'OP-103', 'LOG-201', 'MNT-301'].includes(emp.legajo) && wd.day <= 15) {
              upsertAsistenciaRow({
                empleado_id: emp.id,
                fecha: wd.iso,
                turno: 'Mañana',
                estado_dia: 'PRESENTE',
                hora_entrada: '06:00',
                hora_salida: '12:00',
                horas_normales: 0,
                horas_extra_50: 2,
                horas_extra_100: 4,
                horas_nocturnas: 0,
                tardanza_min: 0,
                origen: 'EXCEL',
                archivo_origen: 'parte_planta_quincena1.xlsx',
                observaciones: 'Guardia de mantenimiento / despacho sábado'
              });
            } else {
              upsertAsistenciaRow({
                empleado_id: emp.id,
                fecha: wd.iso,
                turno: 'Franco',
                estado_dia: 'FRANCO',
                horas_normales: 0,
                origen: 'EXCEL',
                archivo_origen: 'parte_planta_quincena1.xlsx'
              });
            }
            continue;
          }

          // Feriado trabajado para personal de guardia
          if (isFeriado) {
            if (['OP-101', 'OP-103', 'MNT-301', 'ADM-402'].includes(emp.legajo)) {
              upsertAsistenciaRow({
                empleado_id: emp.id,
                fecha: wd.iso,
                turno: emp.turno_habitual === 'Noche' ? 'Noche' : 'Mañana',
                estado_dia: 'FERIADO_TRABAJADO',
                hora_entrada: '06:00',
                hora_salida: '14:00',
                horas_normales: 8,
                horas_extra_100: 8,
                horas_nocturnas: emp.turno_habitual === 'Noche' ? 7 : 0,
                es_feriado: 1,
                origen: 'EXCEL',
                archivo_origen: 'parte_planta_quincena1.xlsx',
                observaciones: 'Cobertura operativa feriado nacional'
              });
            }
            continue;
          }

          // Ausencias injustificadas reales para demostrar pérdida de presentismo
          if (emp.legajo === 'OP-102' && wd.day === 11) {
            upsertAsistenciaRow({
              empleado_id: emp.id,
              fecha: wd.iso,
              turno: 'Tarde',
              estado_dia: 'AUSENTE_INJUSTIFICADO',
              horas_normales: 0,
              origen: 'EXCEL',
              archivo_origen: 'parte_planta_quincena1.xlsx',
              observaciones: 'Sin aviso previo'
            });
            continue;
          }
          if (emp.legajo === 'OP-104' && wd.day === 14) {
            upsertAsistenciaRow({
              empleado_id: emp.id,
              fecha: wd.iso,
              turno: 'Mañana',
              estado_dia: 'AUSENTE_INJUSTIFICADO',
              horas_normales: 0,
              origen: 'EXCEL',
              archivo_origen: 'parte_planta_quincena1.xlsx',
              observaciones: 'Falta sin justificar'
            });
            continue;
          }

          // Jornada laboral estándar con horas extra y nocturnidad según rol
          const isNight = emp.turno_habitual === 'Noche';
          const he50 = (['OP-101', 'LOG-201', 'MNT-301'].includes(emp.legajo) && wd.day % 3 === 0) ? 2 : 0;
          const tardanza = (emp.legajo === 'OP-105' && wd.day === 4) ? 20 : 0;
          upsertAsistenciaRow({
            empleado_id: emp.id,
            fecha: wd.iso,
            turno: emp.turno_habitual,
            estado_dia: 'PRESENTE',
            hora_entrada: isNight ? '22:00' : (emp.turno_habitual === 'Tarde' ? '14:00' : '06:00'),
            hora_salida: isNight ? '06:00' : (emp.turno_habitual === 'Tarde' ? '22:00' : (he50 ? '16:00' : '14:00')),
            horas_normales: 8,
            horas_extra_50: he50,
            horas_extra_100: 0,
            horas_nocturnas: isNight ? 7 : 0,
            tardanza_min: tardanza,
            origen: 'EXCEL',
            archivo_origen: 'parte_planta_quincena1.xlsx',
            observaciones: tardanza ? 'Ingreso demorado por transporte' : ''
          });
        }
      }
    });

    // Novedades médicas, ART y vacaciones con sincronización de asistencia
    createNovedadMedica({
      empleado_id: createdMap['LOG-203'].id,
      tipo: 'ART_ACCIDENTE',
      fecha_inicio: isoDate(year, month, 6),
      fecha_fin: isoDate(year, month, 18),
      diagnostico_resumen: 'Esguince de tobillo derecho en maniobra de descarga',
      entidad_medica: 'Prevención ART',
      nro_siniestro_certificado: 'ART-2026-88412',
      certificado_entregado: true,
      apto_reintegro: 'PENDIENTE',
      estado: 'VIGENTE',
      impacta_presentismo: false,
      observaciones: 'Control traumatológico y alta médica programada.',
      poblar_asistencia: true
    });

    createNovedadMedica({
      empleado_id: createdMap['OP-106'].id,
      tipo: 'ENFERMEDAD_INCULPABLE',
      fecha_inicio: isoDate(year, month, 10),
      fecha_fin: isoDate(year, month, 17),
      diagnostico_resumen: 'Cuadro febril / reposo indicado',
      entidad_medica: 'Médico Laboral Externo',
      nro_siniestro_certificado: '',
      certificado_entregado: false,
      apto_reintegro: 'PENDIENTE',
      estado: 'PENDIENTE_CERTIFICADO',
      impacta_presentismo: false,
      observaciones: 'Notificó por WhatsApp. Falta presentar certificado original en RRHH.',
      poblar_asistencia: true
    });

    createNovedadMedica({
      empleado_id: createdMap['MNT-303'].id,
      tipo: 'VACACIONES',
      fecha_inicio: isoDate(year, month, 7),
      fecha_fin: isoDate(year, month, 20),
      diagnostico_resumen: 'Licencia anual ordinaria período 2026',
      entidad_medica: 'RRHH',
      nro_siniestro_certificado: 'VAC-2026-041',
      certificado_entregado: true,
      apto_reintegro: 'APTO',
      estado: 'VIGENTE',
      impacta_presentismo: false,
      observaciones: '14 días corridos aprobados por Jefatura de Mantenimiento.',
      poblar_asistencia: true
    });

    createNovedadMedica({
      empleado_id: createdMap['OP-105'].id,
      tipo: 'ENFERMEDAD_INCULPABLE',
      fecha_inicio: isoDate(year, month, 1),
      fecha_fin: isoDate(year, month, 2),
      diagnostico_resumen: 'Lumbalgia leve — reintegrada con tareas livianas',
      entidad_medica: 'Medicina Laboral Planta',
      nro_siniestro_certificado: 'CERT-4491',
      certificado_entregado: true,
      apto_reintegro: 'APTO_CON_RESTRICCIONES',
      estado: 'FINALIZADA',
      impacta_presentismo: false,
      observaciones: 'Restricción temporal: evitar levantamiento > 15 kg durante 15 días.',
      poblar_asistencia: false
    });

    // Novedades puntuales de pago del período (adelantos, premios, adicional zona)
    const conceptosByCode = Object.fromEntries(listConceptos().map(c => [c.codigo, c]));
    if (conceptosByCode['170'] && conceptosByCode['340'] && conceptosByCode['210']) {
      createNovedadPago({
        empleado_id: createdMap['OP-101'].id,
        periodo,
        concepto_id: conceptosByCode['170'].id,
        cantidad: 1,
        monto_manual: 85000,
        observaciones: 'Objetivo cumplimiento calidad Línea 1'
      });
      createNovedadPago({
        empleado_id: createdMap['MNT-301'].id,
        periodo,
        concepto_id: conceptosByCode['210'].id,
        cantidad: 1,
        monto_manual: 110000,
        observaciones: 'Guardia operativa en planta externa'
      });
      createNovedadPago({
        empleado_id: createdMap['OP-102'].id,
        periodo,
        concepto_id: conceptosByCode['340'].id,
        cantidad: 1,
        monto_manual: 120000,
        observaciones: 'Adelanto quincenal autorizado'
      });
      createNovedadPago({
        empleado_id: createdMap['LOG-201'].id,
        periodo,
        concepto_id: conceptosByCode['340'].id,
        cantidad: 1,
        monto_manual: 150000,
        observaciones: 'Anticipo de haberes'
      });
    }

    // Perfiles de mapeo preguardados para demostrar reutilización en RRHH
    savePerfilMapeo('Parte Desordenado Planta (Multi-Hoja)', 'RRHH_ASISTENCIA', {
      mapping: {
        'N° Leg.': 'legajo',
        'Ap. y Nombre': 'apellido_nombre',
        'Área / Sector': 'sector',
        'Fec.': 'fecha',
        'Horario': 'turno',
        'Nov. / Est.': 'estado_dia',
        'Ing.': 'hora_entrada',
        'Egr.': 'hora_salida',
        'Hs Norm': 'horas_normales',
        'HE 50%': 'horas_extra_50',
        'HE 100%': 'horas_extra_100',
        'Obs / Cert. Médico': 'observaciones'
      },
      fillDown: true,
      consolidateAllSheets: true
    });

    savePerfilMapeo('Planilla Estándar de Nómina RRHH', 'RRHH_PERSONAL', {
      mapping: {
        legajo: 'legajo',
        cuil: 'cuil',
        apellido_nombre: 'apellido_nombre',
        sector: 'sector',
        puesto: 'puesto',
        categoria: 'categoria',
        convenio: 'convenio',
        modalidad: 'modalidad_pago',
        valor_hora: 'valor_hora',
        sueldo_basico: 'sueldo_basico',
        fecha_ingreso: 'fecha_ingreso'
      },
      fillDown: false,
      consolidateAllSheets: false
    });

    logImportacion({
      archivo: 'parte_planta_quincena1.xlsx',
      destino: 'RRHH_ASISTENCIA',
      hojas_procesadas: 'Planta, Logística, Mantenimiento',
      fila_encabezado: 4,
      total_filas: 175,
      insertadas: 175,
      actualizadas: 0,
      rechazadas: 0,
      advertencias: 2
    });
  }

  // 4. Datos iniciales del módulo de Producción si está vacío
  const prodCount = db.prepare('SELECT COUNT(*) AS c FROM produccion').get().c;
  if (prodCount === 0) {
    const sampleProd = [
      { fecha: isoDate(year, month, 1), turno: 'Mañana', linea: 'Línea 1', producto: 'Pieza A-101', cantidad_producida: 450, cantidad_defectuosa: 8, operario: 'G. Pérez' },
      { fecha: isoDate(year, month, 1), turno: 'Tarde', linea: 'Línea 1', producto: 'Pieza A-101', cantidad_producida: 420, cantidad_defectuosa: 12, operario: 'M. López' },
      { fecha: isoDate(year, month, 1), turno: 'Noche', linea: 'Línea 2', producto: 'Rodamiento B-204', cantidad_producida: 310, cantidad_defectuosa: 5, operario: 'C. Gómez' },
      { fecha: isoDate(year, month, 2), turno: 'Mañana', linea: 'Línea 2', producto: 'Rodamiento B-204', cantidad_producida: 330, cantidad_defectuosa: 7, operario: 'G. Pérez' },
      { fecha: isoDate(year, month, 2), turno: 'Tarde', linea: 'Línea 3', producto: 'Válvula C-305', cantidad_producida: 210, cantidad_defectuosa: 4, operario: 'F. Rossi' },
      { fecha: isoDate(year, month, 2), turno: 'Noche', linea: 'Línea 3', producto: 'Válvula C-305', cantidad_producida: 195, cantidad_defectuosa: 6, operario: 'A. Medina' },
      { fecha: isoDate(year, month, 3), turno: 'Mañana', linea: 'Línea 1', producto: 'Pieza A-101', cantidad_producida: 460, cantidad_defectuosa: 9, operario: 'M. López' },
      { fecha: isoDate(year, month, 3), turno: 'Tarde', linea: 'Línea 2', producto: 'Buje D-410', cantidad_producida: 280, cantidad_defectuosa: 11, operario: 'C. Gómez' },
      { fecha: isoDate(year, month, 3), turno: 'Noche', linea: 'Línea 2', producto: 'Buje D-410', cantidad_producida: 270, cantidad_defectuosa: 8, operario: 'G. Pérez' },
      { fecha: isoDate(year, month, 4), turno: 'Mañana', linea: 'Línea 3', producto: 'Válvula C-305', cantidad_producida: 220, cantidad_defectuosa: 3, operario: 'F. Rossi' },
      { fecha: isoDate(year, month, 4), turno: 'Tarde', linea: 'Línea 1', producto: 'Pieza A-101', cantidad_producida: 440, cantidad_defectuosa: 15, operario: 'A. Medina' },
      { fecha: isoDate(year, month, 4), turno: 'Noche', linea: 'Línea 3', producto: 'Eje Motor E-500', cantidad_producida: 150, cantidad_defectuosa: 2, operario: 'C. Gómez' },
      { fecha: isoDate(year, month, 5), turno: 'Mañana', linea: 'Línea 2', producto: 'Rodamiento B-204', cantidad_producida: 340, cantidad_defectuosa: 6, operario: 'G. Pérez' },
      { fecha: isoDate(year, month, 5), turno: 'Tarde', linea: 'Línea 2', producto: 'Buje D-410', cantidad_producida: 290, cantidad_defectuosa: 10, operario: 'M. López' },
      { fecha: isoDate(year, month, 5), turno: 'Noche', linea: 'Línea 1', producto: 'Pieza A-101', cantidad_producida: 410, cantidad_defectuosa: 14, operario: 'F. Rossi' },
      { fecha: isoDate(year, month, 6), turno: 'Mañana', linea: 'Línea 1', producto: 'Pieza A-101', cantidad_producida: 455, cantidad_defectuosa: 7, operario: 'A. Medina' },
      { fecha: isoDate(year, month, 6), turno: 'Tarde', linea: 'Línea 3', producto: 'Válvula C-305', cantidad_producida: 215, cantidad_defectuosa: 5, operario: 'C. Gómez' },
      { fecha: isoDate(year, month, 6), turno: 'Noche', linea: 'Línea 3', producto: 'Eje Motor E-500', cantidad_producida: 160, cantidad_defectuosa: 3, operario: 'G. Pérez' }
    ];
    insertBatch(sampleProd);
  }

  // 5. Usuarios iniciales separados por rol (contraseñas sobreescribibles por variables de entorno en Render)
  const userCount = db.prepare('SELECT COUNT(*) AS c FROM usuarios').get().c;
  if (userCount === 0) {
    const adminPass = process.env.ADMIN_PASSWORD || 'AdminSGP2026!';
    const rrhhPass = process.env.RRHH_PASSWORD || 'RrhhSGP2026!';
    const supPass = process.env.SUPERVISOR_PASSWORD || 'PlantaSGP2026!';

    runInTransaction(() => {
      createUsuario({
        username: 'admin',
        nombre_completo: 'Administrador SGP',
        rol: 'ADMIN',
        password_hash: hashPassword(adminPass)
      });
      createUsuario({
        username: 'rrhh',
        nombre_completo: 'Analista de RRHH',
        rol: 'RRHH',
        password_hash: hashPassword(rrhhPass)
      });
      createUsuario({
        username: 'supervisor',
        nombre_completo: 'Supervisor de Planta',
        rol: 'SUPERVISOR',
        password_hash: hashPassword(supPass)
      });
      writeAuditLog({
        usuario: 'system',
        rol: 'ADMIN',
        accion: 'SYSTEM_INIT',
        detalle: 'Sistema inicializado con RBAC y protección anti-fuerza bruta',
        ip: 'localhost'
      });
    });
  }
}

module.exports = { seedIfEmpty, getCurrentMonthInfo };
