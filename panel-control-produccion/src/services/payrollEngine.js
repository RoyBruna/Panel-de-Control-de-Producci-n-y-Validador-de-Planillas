const {
  listEmpleados,
  listAsistencia,
  listNovedadesMedicas,
  listConceptos,
  listNovedadesPago,
  getReglasRRHH,
  getMetricas
} = require('../db');

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function getPeriodBounds(periodo) {
  const [y, m] = String(periodo).split('-').map(Number);
  const start = `${y}-${String(m).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const end = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { year: y, month: m, start, end, lastDay };
}

function calcYearsOfService(fechaIngreso, periodEndIso) {
  if (!fechaIngreso) return 0;
  const start = new Date(`${fechaIngreso}T00:00:00Z`);
  const end = new Date(`${periodEndIso}T00:00:00Z`);
  if (isNaN(start) || isNaN(end) || end < start) return 0;
  let years = end.getUTCFullYear() - start.getUTCFullYear();
  const mDiff = end.getUTCMonth() - start.getUTCMonth();
  if (mDiff < 0 || (mDiff === 0 && end.getUTCDate() < start.getUTCDate())) {
    years--;
  }
  return Math.max(0, years);
}

// Motor de pre-liquidación mensual con conceptos configurables y reglas LCT
function calcularPreLiquidacion({ periodo, sector = '', empleado_id = null } = {}) {
  const activePeriod = periodo || new Date().toISOString().slice(0, 7);
  const { start, end } = getPeriodBounds(activePeriod);
  const reglas = getReglasRRHH();

  const empleados = listEmpleados({ sector: sector || undefined })
    .filter(e => (!empleado_id || e.id === Number(empleado_id)) && e.estado_actual !== 'BAJA');

  const asistenciaAll = listAsistencia({ periodo: activePeriod, sector: sector || undefined, limit: 5000 });
  const medicasAll = listNovedadesMedicas({ sector: sector || undefined });
  const conceptosActivos = listConceptos().filter(c => c.activo === 1);
  const novedadesPagoAll = listNovedadesPago({ periodo: activePeriod });

  const asistenciaByEmp = new Map();
  for (const a of asistenciaAll) {
    if (!asistenciaByEmp.has(a.empleado_id)) asistenciaByEmp.set(a.empleado_id, []);
    asistenciaByEmp.get(a.empleado_id).push(a);
  }

  const medicasByEmp = new Map();
  for (const m of medicasAll) {
    if (!medicasByEmp.has(m.empleado_id)) medicasByEmp.set(m.empleado_id, []);
    medicasByEmp.get(m.empleado_id).push(m);
  }

  const novPagoByEmp = new Map();
  for (const np of novedadesPagoAll) {
    if (!novPagoByEmp.has(np.empleado_id)) novPagoByEmp.set(np.empleado_id, []);
    novPagoByEmp.get(np.empleado_id).push(np);
  }

  const conceptosByCode = Object.fromEntries(conceptosActivos.map(c => [c.codigo, c]));
  const jornadaStd = Number(reglas.jornada_diaria_hs || 8);
  const horasMensualBase = Number(reglas.horas_mensual_base || 200);
  const mult50 = Number(reglas.multiplicador_he_50 || 1.5);
  const mult100 = Number(reglas.multiplicador_he_100 || 2.0);
  const recargoNocPct = Number(reglas.recargo_nocturno_pct || 13.33);
  const presentismoPct = Number(reglas.presentismo_pct || 8.33);
  const antiguedadPctAnio = Number(reglas.antiguedad_pct_anio || 1.0);
  const maxInjustPresentismo = Number(reglas.max_injustificadas_presentismo || 1);
  const maxTardanzasPresentismo = Number(reglas.max_tardanzas_min_presentismo || 45);
  const toleranciaTardanza = Number(reglas.tolerancia_tardanza_min || 10);
  const contribucionesPct = Number(reglas.contribuciones_patronales_pct || 24.0);
  const alertaHeMensual = Number(reglas.alerta_he_mensual_hs || 30);

  const liquidaciones = [];
  const porSectorMap = new Map();
  const alertas = [];

  for (const emp of empleados) {
    const rows = asistenciaByEmp.get(emp.id) || [];
    const medRows = (medicasByEmp.get(emp.id) || []).filter(m => m.fecha_inicio <= end && m.fecha_fin >= start);
    const npRows = novPagoByEmp.get(emp.id) || [];

    let diasTrabajados = 0;
    let diasLicenciaPaga = 0;
    let diasInjustificados = 0;
    let diasSuspension = 0;
    let diasFranco = 0;
    let diasFeriadoTrabajado = 0;
    let horasNormales = 0;
    let horasExtra50 = 0;
    let horasExtra100 = 0;
    let horasNocturnas = 0;
    let tardanzaMinTotal = 0;
    let tardanzaExcedidaMin = 0;

    for (const r of rows) {
      horasNormales += Number(r.horas_normales || 0);
      horasExtra50 += Number(r.horas_extra_50 || 0);
      horasExtra100 += Number(r.horas_extra_100 || 0);
      horasNocturnas += Number(r.horas_nocturnas || 0);
      const tMin = Number(r.tardanza_min || 0);
      tardanzaMinTotal += tMin;
      if (tMin > toleranciaTardanza) tardanzaExcedidaMin += tMin;

      switch (r.estado_dia) {
        case 'PRESENTE':
          diasTrabajados++;
          break;
        case 'FERIADO_TRABAJADO':
          diasTrabajados++;
          diasFeriadoTrabajado++;
          break;
        case 'LICENCIA_MEDICA':
        case 'ART':
        case 'VACACIONES':
        case 'AUSENTE_JUSTIFICADO':
        case 'PERMISO_GREMIAL':
        case 'LICENCIA_ESPECIAL':
          diasLicenciaPaga++;
          break;
        case 'AUSENTE_INJUSTIFICADO':
          diasInjustificados++;
          break;
        case 'SUSPENSION':
          diasSuspension++;
          break;
        case 'FRANCO':
          diasFranco++;
          break;
        default:
          diasTrabajados++;
      }
    }

    const tarifaHora = emp.modalidad_pago === 'MENSUAL'
      ? round2(Number(emp.sueldo_basico || 0) / horasMensualBase)
      : Number(emp.valor_hora || 0);

    const horasPagasLicencia = round2(diasLicenciaPaga * jornadaStd);
    const baseHoras = round2(horasNormales + horasPagasLicencia);
    const importeBasico = emp.modalidad_pago === 'MENSUAL'
      ? round2(emp.sueldo_basico)
      : round2(baseHoras * tarifaHora);

    const items = [];
    const pushItem = (codigo, nombre, tipo, cantidad, unidad, importe, nota = '') => {
      const val = round2(importe);
      if (val === 0 && !nota) return;
      items.push({ codigo, nombre, tipo, cantidad: round2(cantidad), unidad, importe: val, nota });
    };

    // 1. Sueldo básico / Horas normales + licencias pagas
    if (conceptosByCode['100']) {
      if (emp.modalidad_pago === 'MENSUAL') {
        pushItem('100', 'Sueldo Básico Mensual', 'HABER_REMUNERATIVO', 1, 'mes', importeBasico);
      } else {
        pushItem(
          '100',
          'Horas Normales y Licencias Pagas',
          'HABER_REMUNERATIVO',
          baseHoras,
          'hs',
          importeBasico,
          diasLicenciaPaga > 0 ? `${round2(horasNormales)} hs trab. + ${horasPagasLicencia} hs lic. paga` : ''
        );
      }
    }

    // 2. Horas extra 50% y 100%
    if (conceptosByCode['110'] && horasExtra50 > 0) {
      pushItem('110', conceptosByCode['110'].nombre, 'HABER_REMUNERATIVO', horasExtra50, 'hs', horasExtra50 * tarifaHora * mult50);
    }
    if (conceptosByCode['120'] && horasExtra100 > 0) {
      pushItem('120', conceptosByCode['120'].nombre, 'HABER_REMUNERATIVO', horasExtra100, 'hs', horasExtra100 * tarifaHora * mult100);
    }

    // 3. Adicional Nocturnidad
    if (conceptosByCode['130'] && horasNocturnas > 0) {
      const impNoc = horasNocturnas * tarifaHora * (recargoNocPct / 100);
      pushItem('130', conceptosByCode['130'].nombre, 'HABER_REMUNERATIVO', horasNocturnas, 'hs', impNoc, `${recargoNocPct}% s/ hora`);
    }

    // 4. Adicional Feriado Trabajado (si no fue ya imputado como HE 100%)
    if (conceptosByCode['140'] && diasFeriadoTrabajado > 0 && horasExtra100 === 0) {
      const hsFer = diasFeriadoTrabajado * jornadaStd;
      pushItem('140', conceptosByCode['140'].nombre, 'HABER_REMUNERATIVO', diasFeriadoTrabajado, 'días', hsFer * tarifaHora);
    }

    // 5. Antigüedad
    const aniosServicio = calcYearsOfService(emp.fecha_ingreso, end);
    if (conceptosByCode['150'] && aniosServicio > 0 && importeBasico > 0) {
      const pctAnt = round2(aniosServicio * antiguedadPctAnio);
      pushItem('150', `Antigüedad (${aniosServicio} ${aniosServicio === 1 ? 'año' : 'años'})`, 'HABER_REMUNERATIVO', pctAnt, '%', importeBasico * (pctAnt / 100));
    }

    // 6. Presentismo y puntualidad
    const medicaQuitaPresentismo = medRows.some(m => m.impacta_presentismo === 1);
    let ganaPresentismo = true;
    let presentismoMotivo = 'Cumple asistencia y puntualidad';

    if (diasInjustificados >= maxInjustPresentismo) {
      ganaPresentismo = false;
      presentismoMotivo = `Perdido: ${diasInjustificados} ausencia(s) injustificada(s)`;
    } else if (diasSuspension > 0) {
      ganaPresentismo = false;
      presentismoMotivo = `Perdido: ${diasSuspension} día(s) de suspensión`;
    } else if (tardanzaMinTotal > maxTardanzasPresentismo) {
      ganaPresentismo = false;
      presentismoMotivo = `Perdido: ${tardanzaMinTotal} min de tardanza (> ${maxTardanzasPresentismo} min)`;
    } else if (medicaQuitaPresentismo) {
      ganaPresentismo = false;
      presentismoMotivo = 'Perdido por novedad con impacto en presentismo';
    } else if (diasTrabajados === 0 && diasLicenciaPaga === 0) {
      ganaPresentismo = false;
      presentismoMotivo = 'Sin jornadas registradas en el período';
    }

    if (conceptosByCode['160'] && ganaPresentismo && importeBasico > 0) {
      const pctPres = Number(conceptosByCode['160'].valor || presentismoPct);
      pushItem('160', conceptosByCode['160'].nombre, 'HABER_REMUNERATIVO', pctPres, '%', importeBasico * (pctPres / 100));
    }

    // 7. Otros conceptos automáticos creados/activados por RRHH
    const handledCodes = new Set(['100', '110', '120', '130', '140', '150', '160', '350']);
    for (const c of conceptosActivos) {
      if (handledCodes.has(c.codigo) || c.forma_calculo === 'MANUAL' || c.forma_calculo === 'PORCENTAJE_BRUTO') continue;
      if (c.aplica_condicion === 'MANUAL') continue;
      if (c.aplica_condicion === 'SIN_INJUSTIFICADAS' && !ganaPresentismo) continue;
      if (c.aplica_condicion === 'SOLO_NOCTURNO' && horasNocturnas <= 0) continue;

      if (c.forma_calculo === 'POR_DIA_TRABAJADO' && diasTrabajados > 0) {
        pushItem(c.codigo, c.nombre, c.tipo, diasTrabajados, 'días', diasTrabajados * Number(c.valor));
      } else if (c.forma_calculo === 'MONTO_FIJO') {
        pushItem(c.codigo, c.nombre, c.tipo, 1, 'fijo', Number(c.valor));
      } else if (c.forma_calculo === 'PORCENTAJE_BASICO' && importeBasico > 0) {
        pushItem(c.codigo, c.nombre, c.tipo, Number(c.valor), '%', importeBasico * (Number(c.valor) / 100));
      }
    }

    // 8. Novedades puntuales cargadas para el empleado en el período (bonos, zona, adelantos, etc.)
    for (const np of npRows) {
      const concept = conceptosActivos.find(c => c.id === np.concepto_id);
      if (!concept) continue;
      const monto = np.monto_manual !== null && np.monto_manual !== undefined
        ? Number(np.monto_manual)
        : Number(np.cantidad || 1) * Number(concept.valor || 0);
      pushItem(concept.codigo, concept.nombre, concept.tipo, Number(np.cantidad || 1), 'u', monto, np.observaciones);
    }

    // 9. Descuento por ausencias injustificadas / tardanzas excedidas
    if (conceptosByCode['350']) {
      let descAusencias = 0;
      const notasDesc = [];
      if (emp.modalidad_pago === 'MENSUAL' && (diasInjustificados + diasSuspension) > 0) {
        descAusencias += (diasInjustificados + diasSuspension) * jornadaStd * tarifaHora;
        notasDesc.push(`${diasInjustificados + diasSuspension} día(s) no trabajado(s)`);
      }
      if (tardanzaExcedidaMin > 0) {
        descAusencias += (tardanzaExcedidaMin / 60) * tarifaHora;
        notasDesc.push(`${tardanzaExcedidaMin} min tardanza`);
      }
      if (descAusencias > 0) {
        pushItem('350', conceptosByCode['350'].nombre, 'DEDUCCION', 1, 'aj', descAusencias, notasDesc.join(' + '));
      }
    }

    // 10. Calcular Bruto Remunerativo y aplicar deducciones porcentuales sobre bruto (leyes sociales)
    const brutoRemunerativo = round2(
      items.filter(i => i.tipo === 'HABER_REMUNERATIVO').reduce((acc, i) => acc + i.importe, 0)
    );

    for (const c of conceptosActivos) {
      if (c.forma_calculo === 'PORCENTAJE_BRUTO' && brutoRemunerativo > 0) {
        const pct = Number(c.valor || 0);
        pushItem(c.codigo, `${c.nombre} (${pct}%)`, c.tipo, pct, '%', brutoRemunerativo * (pct / 100));
      }
    }

    const noRemunerativo = round2(
      items.filter(i => i.tipo === 'HABER_NO_REMUNERATIVO').reduce((acc, i) => acc + i.importe, 0)
    );
    const totalDeducciones = round2(
      items.filter(i => i.tipo === 'DEDUCCION').reduce((acc, i) => acc + i.importe, 0)
    );
    const netoAPagar = round2(Math.max(0, brutoRemunerativo + noRemunerativo - totalDeducciones));
    const costoPatronal = round2(brutoRemunerativo * (contribucionesPct / 100));
    const costoTotalEmpresa = round2(brutoRemunerativo + noRemunerativo + costoPatronal);

    const totalHorasExtra = round2(horasExtra50 + horasExtra100);
    const empAlertas = [];
    if (totalHorasExtra > alertaHeMensual) {
      empAlertas.push(`Exceso de horas extra (${totalHorasExtra} hs > tope ${alertaHeMensual} hs)`);
      alertas.push({
        severidad: 'media',
        categoria: 'Horas Extra',
        legajo: emp.legajo,
        empleado: emp.apellido_nombre,
        mensaje: `${emp.apellido_nombre} (${emp.legajo}) acumula ${totalHorasExtra} hs extras en ${activePeriod} (tope alerta: ${alertaHeMensual} hs).`
      });
    }
    if (!ganaPresentismo && diasInjustificados > 0) {
      empAlertas.push(presentismoMotivo);
      alertas.push({
        severidad: 'media',
        categoria: 'Ausentismo',
        legajo: emp.legajo,
        empleado: emp.apellido_nombre,
        mensaje: `${emp.apellido_nombre} (${emp.legajo}) perdió presentismo por ${diasInjustificados} ausencia(s) injustificada(s).`
      });
    }

    const rowOut = {
      empleado_id: emp.id,
      legajo: emp.legajo,
      cuil: emp.cuil,
      apellido_nombre: emp.apellido_nombre,
      sector: emp.sector,
      puesto: emp.puesto,
      categoria: emp.categoria,
      convenio: emp.convenio,
      modalidad_pago: emp.modalidad_pago,
      estado_actual: emp.estado_actual,
      anios_antiguedad: aniosServicio,
      tarifa_hora: tarifaHora,
      dias_trabajados: diasTrabajados,
      dias_licencia_paga: diasLicenciaPaga,
      dias_injustificados: diasInjustificados,
      dias_suspension: diasSuspension,
      dias_franco: diasFranco,
      horas_normales: round2(horasNormales),
      horas_extra_50: round2(horasExtra50),
      horas_extra_100: round2(horasExtra100),
      horas_nocturnas: round2(horasNocturnas),
      tardanza_min: tardanzaMinTotal,
      gana_presentismo: ganaPresentismo,
      presentismo_motivo: presentismoMotivo,
      bruto_remunerativo: brutoRemunerativo,
      no_remunerativo: noRemunerativo,
      total_deducciones: totalDeducciones,
      neto_a_pagar: netoAPagar,
      costo_patronal: costoPatronal,
      costo_total_empresa: costoTotalEmpresa,
      alertas: empAlertas,
      items
    };

    liquidaciones.push(rowOut);

    if (!porSectorMap.has(emp.sector)) {
      porSectorMap.set(emp.sector, {
        sector: emp.sector,
        dotacion: 0,
        horas_normales: 0,
        horas_extra: 0,
        ausencias_injustificadas: 0,
        dias_licencia_medica_art: 0,
        bruto_remunerativo: 0,
        neto_a_pagar: 0,
        costo_total_empresa: 0
      });
    }
    const sec = porSectorMap.get(emp.sector);
    sec.dotacion++;
    sec.horas_normales = round2(sec.horas_normales + horasNormales);
    sec.horas_extra = round2(sec.horas_extra + totalHorasExtra);
    sec.ausencias_injustificadas += diasInjustificados;
    sec.dias_licencia_medica_art += diasLicenciaPaga;
    sec.bruto_remunerativo = round2(sec.bruto_remunerativo + brutoRemunerativo);
    sec.neto_a_pagar = round2(sec.neto_a_pagar + netoAPagar);
    sec.costo_total_empresa = round2(sec.costo_total_empresa + costoTotalEmpresa);
  }

  const TIPO_MED_LABEL = {
    ENFERMEDAD_INCULPABLE: 'Enfermedad inculpable',
    ART_ACCIDENTE: 'ART Accidente',
    ART_IN_ITINERE: 'ART In Itinere',
    VACACIONES: 'Vacaciones',
    LICENCIA_ESPECIAL: 'Licencia especial'
  };

  // Alertas médicas y de certificados pendientes
  for (const m of medicasAll) {
    const tipoLabel = TIPO_MED_LABEL[m.tipo] || m.tipo.replace(/_/g, ' ');
    if (m.estado === 'PENDIENTE_CERTIFICADO' || (!m.certificado_entregado && m.estado === 'VIGENTE')) {
      alertas.unshift({
        severidad: 'alta',
        categoria: 'Certificado Médico',
        legajo: m.legajo,
        empleado: m.apellido_nombre,
        mensaje: `${m.apellido_nombre} (${m.legajo}) adeuda certificado médico (${tipoLabel} del ${m.fecha_inicio} al ${m.fecha_fin}).`
      });
    } else if (m.estado === 'VIGENTE' && (m.tipo === 'ART_ACCIDENTE' || m.tipo === 'ART_IN_ITINERE')) {
      alertas.unshift({
        severidad: 'alta',
        categoria: 'Seguimiento ART',
        legajo: m.legajo,
        empleado: m.apellido_nombre,
        mensaje: `Caso ART vigente (${m.nro_siniestro_certificado || 'S/N'}) de ${m.apellido_nombre} — ${m.entidad_medica}. Vence: ${m.fecha_fin}.`
      });
    } else if (m.apto_reintegro === 'APTO_CON_RESTRICCIONES') {
      alertas.push({
        severidad: 'info',
        categoria: 'Reintegro Médico',
        legajo: m.legajo,
        empleado: m.apellido_nombre,
        mensaje: `${m.apellido_nombre} (${m.legajo}) reintegrado con restricciones médicas: ${m.observaciones || m.diagnostico_resumen}.`
      });
    }
  }

  const totales = {
    dotacion: liquidaciones.length,
    total_horas_normales: round2(liquidaciones.reduce((a, r) => a + r.horas_normales, 0)),
    total_horas_extra_50: round2(liquidaciones.reduce((a, r) => a + r.horas_extra_50, 0)),
    total_horas_extra_100: round2(liquidaciones.reduce((a, r) => a + r.horas_extra_100, 0)),
    total_horas_nocturnas: round2(liquidaciones.reduce((a, r) => a + r.horas_nocturnas, 0)),
    total_bruto_remunerativo: round2(liquidaciones.reduce((a, r) => a + r.bruto_remunerativo, 0)),
    total_no_remunerativo: round2(liquidaciones.reduce((a, r) => a + r.no_remunerativo, 0)),
    total_deducciones: round2(liquidaciones.reduce((a, r) => a + r.total_deducciones, 0)),
    total_neto_a_pagar: round2(liquidaciones.reduce((a, r) => a + r.neto_a_pagar, 0)),
    total_costo_empresa: round2(liquidaciones.reduce((a, r) => a + r.costo_total_empresa, 0)),
    con_presentismo: liquidaciones.filter(r => r.gana_presentismo).length,
    sin_presentismo: liquidaciones.filter(r => !r.gana_presentismo).length
  };

  return {
    periodo: activePeriod,
    reglas,
    totales,
    por_sector: Array.from(porSectorMap.values()),
    liquidaciones,
    alertas
  };
}

function getResumenEjecutivo({ periodo, sector = '' } = {}) {
  const activePeriod = periodo || new Date().toISOString().slice(0, 7);
  const liq = calcularPreLiquidacion({ periodo: activePeriod, sector });
  const empleados = listEmpleados({ sector: sector || undefined });
  const asistencia = listAsistencia({ periodo: activePeriod, sector: sector || undefined, limit: 5000 });
  const medicas = listNovedadesMedicas({ sector: sector || undefined });
  const prod = getMetricas({});

  const estadosDotacion = {
    ACTIVO: 0,
    LICENCIA_MEDICA: 0,
    ART: 0,
    VACACIONES: 0,
    SUSPENDIDO: 0,
    BAJA: 0
  };
  for (const e of empleados) {
    estadosDotacion[e.estado_actual] = (estadosDotacion[e.estado_actual] || 0) + 1;
  }

  const distribucionAsistencia = {};
  let jornadasEsperadas = 0;
  let jornadasAusentes = 0;
  for (const a of asistencia) {
    distribucionAsistencia[a.estado_dia] = (distribucionAsistencia[a.estado_dia] || 0) + 1;
    if (a.estado_dia !== 'FRANCO') {
      jornadasEsperadas++;
      if (['AUSENTE_INJUSTIFICADO', 'AUSENTE_JUSTIFICADO', 'LICENCIA_MEDICA', 'ART', 'SUSPENSION'].includes(a.estado_dia)) {
        jornadasAusentes++;
      }
    }
  }

  const tasaAusentismo = jornadasEsperadas > 0 ? round2((jornadasAusentes / jornadasEsperadas) * 100) : 0;
  const certificadosPendientes = medicas.filter(m => m.estado === 'PENDIENTE_CERTIFICADO' || (!m.certificado_entregado && m.estado === 'VIGENTE')).length;
  const casosArtActivos = medicas.filter(m => m.estado !== 'FINALIZADA' && (m.tipo === 'ART_ACCIDENTE' || m.tipo === 'ART_IN_ITINERE')).length;

  return {
    periodo: activePeriod,
    kpis: {
      dotacion_total: empleados.filter(e => e.estado_actual !== 'BAJA').length,
      activos: estadosDotacion.ACTIVO,
      en_licencia_medica: estadosDotacion.LICENCIA_MEDICA,
      en_art: estadosDotacion.ART,
      en_vacaciones: estadosDotacion.VACACIONES,
      tasa_ausentismo: tasaAusentismo,
      horas_extra_totales: round2(liq.totales.total_horas_extra_50 + liq.totales.total_horas_extra_100),
      masa_salarial_neta: liq.totales.total_neto_a_pagar,
      costo_laboral_empresa: liq.totales.total_costo_empresa,
      certificados_pendientes: certificadosPendientes,
      casos_art_activos: casosArtActivos,
      produccion_total: prod.total_producido,
      scrap_pct: prod.porcentaje_defectuoso
    },
    estados_dotacion: estadosDotacion,
    distribucion_asistencia: distribucionAsistencia,
    por_sector: liq.por_sector,
    alertas: liq.alertas.slice(0, 12)
  };
}

module.exports = {
  calcularPreLiquidacion,
  getResumenEjecutivo
};
