// Controlador principal de la aplicación SGP & RRHH
(() => {
  const VIEW_META = {
    resumen: ['Tablero Ejecutivo de RRHH y Operaciones', 'Resumen consolidado de dotación, asistencia, control médico y masa salarial'],
    importador: ['Importador Inteligente de Planillas', 'Ingesta resiliente de Excels desordenados, mapeo custom y corrección previa'],
    personal: ['Legajos y Padrón de Personal', 'Administración de empleados, convenios, modalidades y estados vigentes'],
    asistencia: ['Turnos, Asistencia y Control Médico / ART', 'Parte diario de fichadas, horas extra, certificados médicos y seguimiento de reintegros'],
    liquidacion: ['Pre-Liquidación, Pagos e Ítems Configurables', 'Cálculo de haberes, presentismo, antigüedad, deducciones y exportación ejecutiva'],
    produccion: ['Control de Producción y Calidad', 'Indicadores de planta, volumen por turno, tasa de scrap y reportes operativos'],
    seguridad: ['Seguridad, Usuarios y Auditoría', 'Control de accesos por rol (RBAC), bloqueo de cuentas y trazabilidad de eventos']
  };

  const appState = {
    user: null,
    csrfToken: null,
    initialized: false,
    activeView: 'resumen',
    periodo: new Date().toISOString().slice(0, 7),
    sector: '',
    empleados: [],
    conceptos: [],
    liquidacionCache: null,
    charts: {}
  };

  const fmtNum = n => new Intl.NumberFormat('es-AR').format(Math.round(Number(n) || 0));
  const fmtDec = n => new Intl.NumberFormat('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 2 }).format(Number(n) || 0);
  const fmtMoney = n => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(Number(n) || 0);
  const fmtMoneyFull = n => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0);

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function notify(msg, type = 'ok') {
    const area = document.getElementById('toast-area');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    area.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }
  window.AppNotify = notify;

  function showAuthScreen(errorMsg = '') {
    appState.user = null;
    appState.csrfToken = null;
    window.AppCsrfToken = null;
    document.getElementById('app-shell').classList.add('hidden');
    document.getElementById('auth-screen').classList.remove('hidden');
    const errBox = document.getElementById('login-error');
    if (errorMsg) {
      errBox.textContent = errorMsg;
      errBox.classList.remove('hidden');
    } else {
      errBox.classList.add('hidden');
    }
    const uInput = document.getElementById('login-username');
    if (uInput) uInput.focus();
  }
  window.AppOnUnauthorized = () => showAuthScreen('Tu sesión expiró. Iniciá sesión nuevamente.');

  function applyRoleVisibility(rol) {
    document.querySelectorAll('[data-roles]').forEach(el => {
      const allowed = el.dataset.roles.split(',').map(s => s.trim());
      el.classList.toggle('hidden', !allowed.includes(rol));
    });
    const isSupervisor = rol === 'SUPERVISOR';
    const btnExportExec = document.getElementById('btn-exec-export-liq');
    if (btnExportExec) btnExportExec.classList.toggle('hidden', isSupervisor);
    const btnNewEmp = document.getElementById('btn-new-empleado');
    if (btnNewEmp) btnNewEmp.classList.toggle('hidden', isSupervisor);
    const btnExpEmp = document.getElementById('btn-export-personal');
    if (btnExpEmp) btnExpEmp.classList.toggle('hidden', isSupervisor);
    const btnNewMed = document.getElementById('btn-new-medica');
    if (btnNewMed) btnNewMed.classList.toggle('hidden', isSupervisor);
  }

  async function api(url, opts = {}) {
    const method = String(opts.method || 'GET').toUpperCase();
    const headers = { ...(opts.headers || {}) };
    if (opts.body && !(opts.body instanceof FormData) && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && appState.csrfToken) {
      headers['X-CSRF-Token'] = appState.csrfToken;
    }
    const res = await fetch(url, {
      credentials: 'same-origin',
      ...opts,
      headers
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !url.startsWith('/api/auth/login')) {
      showAuthScreen(data.error || 'Sesión expirada. Iniciá sesión nuevamente.');
      throw new Error(data.error || 'Sesión requerida');
    }
    if (!res.ok) throw new Error(data.error || 'Error en la operación');
    return data;
  }

  function estadoBadge(estado) {
    const map = {
      ACTIVO: ['badge-success', 'Activo'],
      PRESENTE: ['badge-success', 'Presente'],
      FERIADO_TRABAJADO: ['badge-blue', 'Feriado Trab.'],
      FRANCO: ['badge-neutral', 'Franco'],
      VACACIONES: ['badge-blue', 'Vacaciones'],
      LICENCIA_MEDICA: ['badge-amber', 'Lic. Médica'],
      ENFERMEDAD_INCULPABLE: ['badge-amber', 'Enf. Inculpable'],
      ART: ['badge-danger', 'ART'],
      ART_ACCIDENTE: ['badge-danger', 'ART Accidente'],
      ART_IN_ITINERE: ['badge-danger', 'ART In Itinere'],
      AUSENTE_INJUSTIFICADO: ['badge-danger', 'Aus. Injust.'],
      AUSENTE_JUSTIFICADO: ['badge-neutral', 'Aus. Justif.'],
      SUSPENDIDO: ['badge-danger', 'Suspendido'],
      SUSPENSION: ['badge-danger', 'Suspensión'],
      LICENCIA_ESPECIAL: ['badge-blue', 'Lic. Especial'],
      PERMISO_GREMIAL: ['badge-neutral', 'Gremial'],
      BAJA: ['badge-neutral', 'Baja'],
      VIGENTE: ['badge-amber', 'Vigente'],
      PENDIENTE_CERTIFICADO: ['badge-danger', 'Pend. Certif.'],
      FINALIZADA: ['badge-success', 'Finalizada']
    };
    const [cls, lbl] = map[estado] || ['badge-neutral', estado || '-'];
    return `<span class="badge ${cls}">${esc(lbl)}</span>`;
  }

  /* ==================== MODAL REUTILIZABLE ==================== */
  function openModal(title, htmlContent) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = htmlContent;
    document.getElementById('modal-backdrop').classList.remove('hidden');
  }

  function closeModal() {
    document.getElementById('modal-backdrop').classList.add('hidden');
  }

  /* ==================== NAVEGACIÓN ==================== */
  function switchView(viewName) {
    appState.activeView = viewName;
    document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === viewName));
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === `view-${viewName}`));
    const [title, sub] = VIEW_META[viewName] || ['Panel', ''];
    document.getElementById('topbar-title').textContent = title;
    document.getElementById('topbar-sub').textContent = sub;
    document.getElementById('sidebar').classList.remove('open');

    if (viewName === 'resumen') loadResumenEjecutivo();
    if (viewName === 'personal') loadEmpleados();
    if (viewName === 'asistencia') { loadAsistencia(); loadMedicas(); }
    if (viewName === 'liquidacion') { loadLiquidacion(); loadConceptos(); loadReglasYNovedades(); }
    if (viewName === 'produccion') loadProduccion();
    if (viewName === 'importador') window.SmartImporter.loadHistoryAndProfiles();
    if (viewName === 'seguridad') loadSeguridad();
  }

  async function refreshAll() {
    await loadSectores();
    await loadEmpleadosCache();
    await loadConceptosCache();
    if (appState.activeView === 'resumen') await loadResumenEjecutivo();
    if (appState.activeView === 'personal') await loadEmpleados();
    if (appState.activeView === 'asistencia') { await loadAsistencia(); await loadMedicas(); }
    if (appState.activeView === 'liquidacion' && appState.user?.rol !== 'SUPERVISOR') {
      await loadLiquidacion(); await loadConceptos(); await loadReglasYNovedades();
    }
    if (appState.activeView === 'produccion') await loadProduccion();
    if (appState.activeView === 'seguridad' && appState.user?.rol === 'ADMIN') await loadSeguridad();
  }
  window.AppRefreshAll = refreshAll;

  async function loadSectores() {
    try {
      const sectores = await api('/api/rrhh/sectores');
      const fill = (id, firstLabel) => {
        const sel = document.getElementById(id);
        const cur = sel.value;
        sel.innerHTML = `<option value="">${firstLabel}</option>` + sectores.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
        if (cur) sel.value = cur;
      };
      fill('global-sector', 'Todos los sectores');
      fill('emp-filter-sector', 'Todos los sectores');
    } catch (e) {}
  }

  async function loadEmpleadosCache() {
    appState.empleados = await api('/api/rrhh/empleados');
  }

  async function loadConceptosCache() {
    if (!appState.user || appState.user.rol === 'SUPERVISOR') {
      appState.conceptos = [];
      return;
    }
    appState.conceptos = await api('/api/rrhh/conceptos');
  }

  /* ==================== 1. TABLERO EJECUTIVO ==================== */
  async function loadResumenEjecutivo() {
    try {
      const params = new URLSearchParams({ periodo: appState.periodo });
      if (appState.sector) params.append('sector', appState.sector);
      const data = await api(`/api/rrhh/resumen?${params}`);

      if (data.periodo && data.periodo !== appState.periodo) {
        appState.periodo = data.periodo;
        document.getElementById('global-periodo').value = data.periodo;
      }

      const k = data.kpis;
      document.getElementById('exec-dotacion-total').textContent = `${k.dotacion_total} legajos`;
      document.getElementById('exec-activos').textContent = `${k.activos} / ${k.dotacion_total}`;
      document.getElementById('exec-estados-sub').textContent =
        `Médica: ${k.en_licencia_medica} · ART: ${k.en_art} · Vac: ${k.en_vacaciones}`;

      document.getElementById('exec-ausentismo').textContent = `${k.tasa_ausentismo.toFixed(2)}%`;
      document.getElementById('exec-ausentismo-tag').className =
        `badge ${k.tasa_ausentismo > 8 ? 'badge-danger' : k.tasa_ausentismo > 4 ? 'badge-amber' : 'badge-success'}`;
      document.getElementById('exec-med-alert').textContent =
        `Certif. pend: ${k.certificados_pendientes} · ART: ${k.casos_art_activos}`;

      document.getElementById('exec-he').textContent = `${fmtDec(k.horas_extra_totales)} hs`;
      document.getElementById('exec-neto').textContent = k.masa_salarial_neta === null ? 'Restringido' : fmtMoney(k.masa_salarial_neta);
      document.getElementById('exec-costo-empresa').textContent = k.costo_laboral_empresa === null
        ? 'Solo ADMIN / RRHH'
        : `Costo empresa: ${fmtMoney(k.costo_laboral_empresa)}`;

      document.getElementById('exec-prod-total').textContent = `${fmtNum(k.produccion_total)} u`;
      document.getElementById('exec-prod-scrap').textContent = `Tasa de scrap: ${Number(k.scrap_pct).toFixed(2)}%`;

      // Alertas
      const alDiv = document.getElementById('exec-alertas-list');
      if (!data.alertas.length) {
        alDiv.innerHTML = '<div class="text-muted">Sin alertas críticas para este período.</div>';
      } else {
        alDiv.innerHTML = data.alertas.map(a => `
          <div class="alert-item alert-${esc(a.severidad)}">
            <div>
              <span class="badge ${a.severidad === 'alta' ? 'badge-danger' : a.severidad === 'media' ? 'badge-amber' : 'badge-slate'}">${esc(a.categoria)}</span>
              <span style="margin-left:6px;">${esc(a.mensaje)}</span>
            </div>
          </div>
        `).join('');
      }

      // Tabla sectores
      const sb = document.getElementById('exec-sectores-body');
      sb.innerHTML = data.por_sector.map(s => `
        <tr>
          <td><strong>${esc(s.sector)}</strong></td>
          <td class="num">${s.dotacion}</td>
          <td class="num">${fmtDec(s.horas_normales)}</td>
          <td class="num">${fmtDec(s.horas_extra)}</td>
          <td class="num ${s.ausencias_injustificadas > 0 ? 'text-danger' : ''}">${s.ausencias_injustificadas}</td>
          <td class="num"><strong>${s.neto_a_pagar === null ? 'Restringido' : fmtMoney(s.neto_a_pagar)}</strong></td>
        </tr>
      `).join('') || '<tr><td colspan="6" class="text-muted">Sin datos en el período.</td></tr>';

      renderExecCharts(data);
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  function renderExecCharts(data) {
    if (appState.charts.sectores) appState.charts.sectores.destroy();
    const ctxSec = document.getElementById('chart-rrhh-sectores').getContext('2d');
    const hideSalary = appState.user?.rol === 'SUPERVISOR';
    const datasets = [];
    if (!hideSalary) {
      datasets.push({
        label: 'Neto a Pagar (Miles $)',
        data: data.por_sector.map(s => Math.round((s.neto_a_pagar || 0) / 1000)),
        backgroundColor: '#1b365d',
        borderRadius: 2,
        yAxisID: 'y'
      });
    }
    datasets.push({
      label: 'Horas Extra',
      data: data.por_sector.map(s => s.horas_extra),
      backgroundColor: '#64748b',
      borderRadius: 2,
      yAxisID: hideSalary ? 'y' : 'y1'
    });
    appState.charts.sectores = new Chart(ctxSec, {
      type: 'bar',
      data: {
        labels: data.por_sector.map(s => s.sector),
        datasets
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'top', labels: { font: { size: 11 }, boxWidth: 12 } } },
        scales: hideSalary
          ? {
              x: { grid: { display: false }, ticks: { font: { size: 10.5 } } },
              y: { beginAtZero: true, title: { display: true, text: 'Horas Extra', font: { size: 10 } }, grid: { color: '#e2e8f0' } }
            }
          : {
              x: { grid: { display: false }, ticks: { font: { size: 10.5 } } },
              y: { beginAtZero: true, title: { display: true, text: 'Miles ARS', font: { size: 10 } }, grid: { color: '#e2e8f0' } },
              y1: { beginAtZero: true, position: 'right', title: { display: true, text: 'Horas Extra', font: { size: 10 } }, grid: { drawOnChartArea: false } }
            }
      }
    });

    if (appState.charts.estados) appState.charts.estados.destroy();
    const ctxEst = document.getElementById('chart-rrhh-estados').getContext('2d');
    const entries = Object.entries(data.distribucion_asistencia).filter(([, v]) => v > 0);
    const palette = {
      PRESENTE: '#1b365d',
      FRANCO: '#cbd5e1',
      FERIADO_TRABAJADO: '#3b82f6',
      VACACIONES: '#64748b',
      LICENCIA_MEDICA: '#d97706',
      ART: '#dc2626',
      AUSENTE_INJUSTIFICADO: '#991b1b',
      AUSENTE_JUSTIFICADO: '#94a3b8'
    };
    appState.charts.estados = new Chart(ctxEst, {
      type: 'doughnut',
      data: {
        labels: entries.map(([k]) => k.replace(/_/g, ' ')),
        datasets: [{
          data: entries.map(([, v]) => v),
          backgroundColor: entries.map(([k]) => palette[k] || '#475569'),
          borderColor: '#ffffff',
          borderWidth: 1
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '62%',
        plugins: { legend: { position: 'bottom', labels: { font: { size: 10.5 }, boxWidth: 11 } } }
      }
    });
  }

  /* ==================== 3. LEGAJOS Y PERSONAL ==================== */
  async function loadEmpleados() {
    try {
      const p = new URLSearchParams();
      const q = document.getElementById('emp-search').value.trim();
      const sec = document.getElementById('emp-filter-sector').value;
      const est = document.getElementById('emp-filter-estado').value;
      const mod = document.getElementById('emp-filter-modalidad').value;
      if (q) p.append('q', q);
      if (sec) p.append('sector', sec);
      if (est) p.append('estado', est);
      if (mod) p.append('modalidad', mod);

      const rows = await api(`/api/rrhh/empleados?${p}`);
      const tbody = document.getElementById('empleados-body');
      if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="8" class="text-muted">No se encontraron legajos con esos filtros.</td></tr>';
        return;
      }

      const isSupervisor = appState.user?.rol === 'SUPERVISOR';
      tbody.innerHTML = rows.map(e => `
        <tr>
          <td class="mono"><strong>${esc(e.legajo)}</strong></td>
          <td><strong>${esc(e.apellido_nombre)}</strong><div class="text-muted mono">${esc(e.cuil || 'Sin CUIL')}</div></td>
          <td>${esc(e.sector)}<div class="text-muted">${esc(e.puesto)}</div></td>
          <td>${esc(e.convenio)}<div class="text-muted">${esc(e.categoria)}</div></td>
          <td>${esc(e.turno_habitual)}</td>
          <td class="num">
            <span class="badge badge-neutral">${esc(e.modalidad_pago)}</span>
            <div><strong>${isSupervisor ? 'Restringido' : (e.modalidad_pago === 'MENSUAL' ? fmtMoney(e.sueldo_basico) + '/mes' : fmtMoney(e.valor_hora) + '/hs')}</strong></div>
          </td>
          <td>${estadoBadge(e.estado_actual)}</td>
          <td class="num">
            <button class="btn btn-outline btn-xs" data-ficha-emp="${e.id}">Ficha</button>
            ${isSupervisor ? '' : `<button class="btn btn-secondary btn-xs" data-edit-emp="${e.id}">Editar</button>`}
          </td>
        </tr>
      `).join('');

      tbody.querySelectorAll('[data-edit-emp]').forEach(b => {
        b.addEventListener('click', () => {
          const emp = rows.find(x => x.id === Number(b.dataset.editEmp));
          if (emp) openEmpleadoFormModal(emp);
        });
      });

      tbody.querySelectorAll('[data-ficha-emp]').forEach(b => {
        b.addEventListener('click', () => openFichaEmpleado(Number(b.dataset.fichaEmp)));
      });
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  function openEmpleadoFormModal(emp = null) {
    const isEdit = Boolean(emp);
    const v = emp || {
      legajo: '', cuil: '', apellido_nombre: '', sector: 'Planta - Línea 1', puesto: 'Operario',
      categoria: 'Cat. B', convenio: 'Alimentación', turno_habitual: 'Mañana',
      fecha_ingreso: new Date().toISOString().slice(0, 10), modalidad_pago: 'HORA',
      valor_hora: 7000, sueldo_basico: 0, estado_actual: 'ACTIVO', obra_social: '', observaciones: ''
    };

    openModal(isEdit ? `Editar Legajo ${v.legajo}` : 'Alta de Nuevo Legajo', `
      <form id="emp-modal-form" class="form-grid-2">
        <div class="field"><label>Legajo *</label><input name="legajo" required class="form-control" value="${esc(v.legajo)}"></div>
        <div class="field"><label>CUIL</label><input name="cuil" class="form-control" value="${esc(v.cuil)}" placeholder="20-XXXXXXXX-X"></div>
        <div class="field full-span"><label>Apellido y Nombre *</label><input name="apellido_nombre" required class="form-control" value="${esc(v.apellido_nombre)}"></div>
        <div class="field"><label>Sector *</label><input name="sector" required class="form-control" value="${esc(v.sector)}"></div>
        <div class="field"><label>Puesto</label><input name="puesto" class="form-control" value="${esc(v.puesto)}"></div>
        <div class="field"><label>Categoría</label><input name="categoria" class="form-control" value="${esc(v.categoria)}"></div>
        <div class="field"><label>Convenio (CCT)</label><input name="convenio" class="form-control" value="${esc(v.convenio)}"></div>
        <div class="field"><label>Turno Habitual</label>
          <select name="turno_habitual" class="form-control">
            ${['Mañana', 'Tarde', 'Noche', 'Rotativo'].map(t => `<option ${v.turno_habitual === t ? 'selected' : ''}>${t}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Fecha de Ingreso</label><input type="date" name="fecha_ingreso" class="form-control" value="${esc(v.fecha_ingreso)}"></div>
        <div class="field"><label>Modalidad de Pago</label>
          <select name="modalidad_pago" class="form-control">
            <option value="HORA" ${v.modalidad_pago === 'HORA' ? 'selected' : ''}>Jornalizado (Valor Hora)</option>
            <option value="MENSUAL" ${v.modalidad_pago === 'MENSUAL' ? 'selected' : ''}>Mensualizado (Básico)</option>
          </select>
        </div>
        <div class="field"><label>Estado Actual</label>
          <select name="estado_actual" class="form-control">
            ${['ACTIVO', 'LICENCIA_MEDICA', 'ART', 'VACACIONES', 'SUSPENDIDO', 'BAJA'].map(s => `<option value="${s}" ${v.estado_actual === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Valor Hora ($)</label><input type="number" step="50" name="valor_hora" class="form-control" value="${v.valor_hora}"></div>
        <div class="field"><label>Sueldo Básico Mensual ($)</label><input type="number" step="1000" name="sueldo_basico" class="form-control" value="${v.sueldo_basico}"></div>
        <div class="field"><label>Obra Social</label><input name="obra_social" class="form-control" value="${esc(v.obra_social)}"></div>
        <div class="field"><label>Observaciones</label><input name="observaciones" class="form-control" value="${esc(v.observaciones)}"></div>
        <div class="field full-span" style="flex-direction:row; justify-content:flex-end; gap:8px; margin-top:8px;">
          <button type="button" class="btn btn-outline" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Guardar Cambios' : 'Crear Legajo'}</button>
        </div>
      </form>
    `);

    document.getElementById('btn-cancel-modal').addEventListener('click', closeModal);
    document.getElementById('emp-modal-form').addEventListener('submit', async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        if (isEdit) {
          await api(`/api/rrhh/empleados/${emp.id}`, { method: 'PUT', body: JSON.stringify(body) });
          notify('Legajo actualizado.');
        } else {
          await api('/api/rrhh/empleados', { method: 'POST', body: JSON.stringify(body) });
          notify('Legajo creado correctamente.');
        }
        closeModal();
        await refreshAll();
      } catch (err) {
        notify(err.message, 'error');
      }
    });
  }

  async function openFichaEmpleado(empId) {
    try {
      const data = await api(`/api/rrhh/empleados/${empId}?periodo=${appState.periodo}`);
      const e = data.empleado;
      const l = data.pre_liquidacion;

      openModal(`Ficha Integral — ${e.legajo} · ${e.apellido_nombre}`, `
        <div class="recibo-header">
          <div><span class="text-muted">CUIL / Ingreso</span><br><strong>${esc(e.cuil || '-')}</strong> · ${esc(e.fecha_ingreso)}</div>
          <div><span class="text-muted">Sector / Puesto</span><br><strong>${esc(e.sector)}</strong> · ${esc(e.puesto)}</div>
          <div><span class="text-muted">Estado / Obra Social</span><br>${estadoBadge(e.estado_actual)} · ${esc(e.obra_social || '-')}</div>
        </div>

        ${l ? `
          <div class="recibo-totals mb-3">
            <div class="recibo-tot-box"><span>Días Trab. / Lic. / Aus.</span><strong>${l.dias_trabajados} / ${l.dias_licencia_paga} / ${l.dias_injustificados}</strong></div>
            <div class="recibo-tot-box"><span>Horas (N / 50 / 100)</span><strong>${l.horas_normales} / ${l.horas_extra_50} / ${l.horas_extra_100}</strong></div>
            <div class="recibo-tot-box"><span>Presentismo</span><strong>${l.gana_presentismo ? 'SÍ' : 'NO'}</strong></div>
            <div class="recibo-tot-box neto"><span>Neto Estimado (${data.periodo})</span><strong>${fmtMoney(l.neto_a_pagar)}</strong></div>
          </div>
        ` : ''}

        <h4 style="font-size:12px; text-transform:uppercase; color:#475569; margin-bottom:6px;">Historial Médico / ART / Licencias (${data.medicas.length})</h4>
        <div class="table-wrap mb-3">
          <table class="data-table compact-table">
            <thead><tr><th>Tipo</th><th>Período</th><th>Certificado</th><th>Apto</th><th>Estado</th></tr></thead>
            <tbody>
              ${data.medicas.map(m => `
                <tr>
                  <td>${estadoBadge(m.tipo)}</td>
                  <td class="mono">${esc(m.fecha_inicio)} → ${esc(m.fecha_fin)} (${m.dias_totales}d)</td>
                  <td>${m.certificado_entregado ? '<span class="badge badge-success">Entregado</span>' : '<span class="badge badge-danger">Pendiente</span>'}</td>
                  <td>${esc(m.apto_reintegro)}</td>
                  <td>${estadoBadge(m.estado)}</td>
                </tr>
              `).join('') || '<tr><td colspan="5" class="text-muted">Sin antecedentes médicos ni licencias registradas.</td></tr>'}
            </tbody>
          </table>
        </div>

        <h4 style="font-size:12px; text-transform:uppercase; color:#475569; margin-bottom:6px;">Últimas Jornadas Registradas (${data.periodo})</h4>
        <div class="table-wrap">
          <table class="data-table compact-table">
            <thead><tr><th>Fecha</th><th>Turno</th><th>Estado</th><th class="num">Hs Norm</th><th class="num">HE 50%</th><th class="num">HE 100%</th><th>Obs.</th></tr></thead>
            <tbody>
              ${data.asistencia.slice(0, 15).map(a => `
                <tr>
                  <td class="mono">${esc(a.fecha)}</td>
                  <td>${esc(a.turno)}</td>
                  <td>${estadoBadge(a.estado_dia)}</td>
                  <td class="num">${fmtDec(a.horas_normales)}</td>
                  <td class="num">${fmtDec(a.horas_extra_50)}</td>
                  <td class="num">${fmtDec(a.horas_extra_100)}</td>
                  <td>${esc(a.observaciones || '')}</td>
                </tr>
              `).join('') || '<tr><td colspan="7" class="text-muted">Sin jornadas cargadas en este período.</td></tr>'}
            </tbody>
          </table>
        </div>
      `);
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  /* ==================== 4. ASISTENCIA, TURNOS Y CONTROL MÉDICO ==================== */
  async function loadAsistencia() {
    try {
      const p = new URLSearchParams({ periodo: appState.periodo, limit: '250' });
      if (appState.sector) p.append('sector', appState.sector);
      const q = document.getElementById('asis-search').value.trim();
      const turno = document.getElementById('asis-filter-turno').value;
      const estado = document.getElementById('asis-filter-estado').value;
      if (q) p.append('q', q);
      if (turno) p.append('turno', turno);
      if (estado) p.append('estado_dia', estado);

      const rows = await api(`/api/rrhh/asistencia?${p}`);
      const tbody = document.getElementById('asistencia-body');
      if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="13" class="text-muted">Sin jornadas para los filtros seleccionados.</td></tr>';
        return;
      }

      tbody.innerHTML = rows.map(a => `
        <tr>
          <td class="mono">${esc(a.fecha)}</td>
          <td><strong>${esc(a.legajo)}</strong> · ${esc(a.apellido_nombre)}</td>
          <td>${esc(a.sector)}</td>
          <td>${esc(a.turno)}</td>
          <td>${estadoBadge(a.estado_dia)}</td>
          <td class="mono">${a.hora_entrada ? `${esc(a.hora_entrada)}-${esc(a.hora_salida)}` : '-'}</td>
          <td class="num">${fmtDec(a.horas_normales)}</td>
          <td class="num">${a.horas_extra_50 > 0 ? `<strong>${fmtDec(a.horas_extra_50)}</strong>` : '0'}</td>
          <td class="num">${a.horas_extra_100 > 0 ? `<strong>${fmtDec(a.horas_extra_100)}</strong>` : '0'}</td>
          <td class="num">${fmtDec(a.horas_nocturnas)}</td>
          <td class="num ${a.tardanza_min > 10 ? 'text-danger' : ''}">${a.tardanza_min || 0}m</td>
          <td>${esc(a.observaciones || '')}</td>
          <td class="num"><button class="btn btn-danger-outline btn-xs" data-del-asis="${a.id}">×</button></td>
        </tr>
      `).join('');

      tbody.querySelectorAll('[data-del-asis]').forEach(b => {
        b.addEventListener('click', async () => {
          await api(`/api/rrhh/asistencia/${b.dataset.delAsis}`, { method: 'DELETE' });
          notify('Registro de asistencia eliminado.');
          await loadAsistencia();
        });
      });
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  function openAsistenciaModal() {
    const empOpts = appState.empleados.map(e => `<option value="${e.id}">${esc(e.legajo)} — ${esc(e.apellido_nombre)} (${esc(e.sector)})</option>`).join('');
    openModal('Registrar Jornada / Novedad Diaria', `
      <form id="asis-modal-form" class="form-grid-2">
        <div class="field full-span"><label>Empleado *</label><select name="empleado_id" required class="form-control">${empOpts}</select></div>
        <div class="field"><label>Fecha *</label><input type="date" name="fecha" required class="form-control" value="${new Date().toISOString().slice(0, 10)}"></div>
        <div class="field"><label>Turno</label>
          <select name="turno" class="form-control">
            <option>Mañana</option><option>Tarde</option><option>Noche</option><option>Rotativo</option><option>Franco</option>
          </select>
        </div>
        <div class="field"><label>Estado del Día</label>
          <select name="estado_dia" class="form-control">
            <option value="PRESENTE">Presente</option>
            <option value="FERIADO_TRABAJADO">Feriado Trabajado</option>
            <option value="AUSENTE_INJUSTIFICADO">Ausente Injustificado</option>
            <option value="AUSENTE_JUSTIFICADO">Ausente Justificado</option>
            <option value="LICENCIA_MEDICA">Licencia Médica</option>
            <option value="ART">ART</option>
            <option value="VACACIONES">Vacaciones</option>
            <option value="FRANCO">Franco</option>
            <option value="SUSPENSION">Suspensión</option>
          </select>
        </div>
        <div class="field"><label>Tardanza (minutos)</label><input type="number" name="tardanza_min" class="form-control" value="0" min="0"></div>
        <div class="field"><label>Hora Entrada</label><input type="time" name="hora_entrada" class="form-control" value="06:00"></div>
        <div class="field"><label>Hora Salida</label><input type="time" name="hora_salida" class="form-control" value="14:00"></div>
        <div class="field"><label>Horas Normales</label><input type="number" step="0.5" name="horas_normales" class="form-control" value="8"></div>
        <div class="field"><label>Horas Extra 50%</label><input type="number" step="0.5" name="horas_extra_50" class="form-control" value="0"></div>
        <div class="field"><label>Horas Extra 100%</label><input type="number" step="0.5" name="horas_extra_100" class="form-control" value="0"></div>
        <div class="field"><label>Horas Nocturnas</label><input type="number" step="0.5" name="horas_nocturnas" class="form-control" value="0"></div>
        <div class="field full-span"><label>Observaciones</label><input name="observaciones" class="form-control" placeholder="Detalle operativo, motivo de ausencia o turno especial"></div>
        <div class="field full-span" style="flex-direction:row; justify-content:flex-end; gap:8px;">
          <button type="button" class="btn btn-outline" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary">Guardar Jornada</button>
        </div>
      </form>
    `);
    document.getElementById('btn-cancel-modal').addEventListener('click', closeModal);
    document.getElementById('asis-modal-form').addEventListener('submit', async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        await api('/api/rrhh/asistencia', { method: 'POST', body: JSON.stringify(body) });
        notify('Jornada guardada en el parte diario.');
        closeModal();
        await loadAsistencia();
      } catch (err) {
        notify(err.message, 'error');
      }
    });
  }

  async function loadMedicas() {
    try {
      const p = new URLSearchParams();
      if (appState.sector) p.append('sector', appState.sector);
      const est = document.getElementById('med-filter-estado').value;
      const tipo = document.getElementById('med-filter-tipo').value;
      if (est) p.append('estado', est);
      if (tipo) p.append('tipo', tipo);

      const rows = await api(`/api/rrhh/medicas?${p}`);
      const tbody = document.getElementById('medicas-body');
      if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="8" class="text-muted">Sin licencias ni novedades médicas registradas.</td></tr>';
        return;
      }

      tbody.innerHTML = rows.map(m => `
        <tr>
          <td><strong>${esc(m.legajo)}</strong> · ${esc(m.apellido_nombre)}<div class="text-muted">${esc(m.sector)}</div></td>
          <td>${estadoBadge(m.tipo)}<div class="text-muted">${esc(m.diagnostico_resumen)}</div></td>
          <td class="mono">${esc(m.fecha_inicio)}<br>al ${esc(m.fecha_fin)} <strong>(${m.dias_totales}d)</strong></td>
          <td>${esc(m.entidad_medica || '-')}<div class="text-muted mono">${esc(m.nro_siniestro_certificado || 'S/N')}</div></td>
          <td>${m.certificado_entregado ? '<span class="badge badge-success">ENTREGADO</span>' : '<span class="badge badge-danger">PENDIENTE</span>'}</td>
          <td><span class="badge badge-neutral">${esc(m.apto_reintegro)}</span></td>
          <td>${estadoBadge(m.estado)}</td>
          <td class="num">
            ${!m.certificado_entregado ? `<button class="btn btn-outline btn-xs" data-cert-ok="${m.id}">Recibí Cert.</button>` : ''}
            ${m.estado !== 'FINALIZADA' ? `<button class="btn btn-secondary btn-xs" data-close-med="${m.id}">Dar Alta</button>` : ''}
            <button class="btn btn-danger-outline btn-xs" data-del-med="${m.id}">×</button>
          </td>
        </tr>
      `).join('');

      tbody.querySelectorAll('[data-cert-ok]').forEach(b => {
        b.addEventListener('click', async () => {
          await api(`/api/rrhh/medicas/${b.dataset.certOk}`, {
            method: 'PUT',
            body: JSON.stringify({ certificado_entregado: true, estado: 'VIGENTE' })
          });
          notify('Certificado médico registrado como entregado.');
          await refreshAll();
        });
      });

      tbody.querySelectorAll('[data-close-med]').forEach(b => {
        b.addEventListener('click', async () => {
          await api(`/api/rrhh/medicas/${b.dataset.closeMed}`, {
            method: 'PUT',
            body: JSON.stringify({ estado: 'FINALIZADA', apto_reintegro: 'APTO', certificado_entregado: true })
          });
          notify('Alta médica registrada. Estado del empleado sincronizado a ACTIVO.');
          await refreshAll();
        });
      });

      tbody.querySelectorAll('[data-del-med]').forEach(b => {
        b.addEventListener('click', async () => {
          await api(`/api/rrhh/medicas/${b.dataset.delMed}`, { method: 'DELETE' });
          notify('Registro médico eliminado.');
          await refreshAll();
        });
      });
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  function openMedicaModal() {
    const empOpts = appState.empleados.map(e => `<option value="${e.id}">${esc(e.legajo)} — ${esc(e.apellido_nombre)}</option>`).join('');
    const today = new Date().toISOString().slice(0, 10);
    openModal('Registrar Parte Médico, ART o Licencia', `
      <form id="med-modal-form" class="form-grid-2">
        <div class="field full-span"><label>Empleado *</label><select name="empleado_id" required class="form-control">${empOpts}</select></div>
        <div class="field"><label>Tipo de Novedad *</label>
          <select name="tipo" class="form-control">
            <option value="ENFERMEDAD_INCULPABLE">Enfermedad Inculpable</option>
            <option value="ART_ACCIDENTE">ART — Accidente de Trabajo</option>
            <option value="ART_IN_ITINERE">ART — Accidente In Itinere</option>
            <option value="VACACIONES">Vacaciones / Licencia Anual</option>
            <option value="LICENCIA_ESPECIAL">Licencia Especial (Examen/Duelo/Paternidad)</option>
          </select>
        </div>
        <div class="field"><label>Entidad Médica / ART</label><input name="entidad_medica" class="form-control" placeholder="Ej. Prevención ART / Médico Laboral"></div>
        <div class="field"><label>Fecha Inicio *</label><input type="date" name="fecha_inicio" required class="form-control" value="${today}"></div>
        <div class="field"><label>Fecha Fin Estimada *</label><input type="date" name="fecha_fin" required class="form-control" value="${today}"></div>
        <div class="field"><label>N° Siniestro / Certificado</label><input name="nro_siniestro_certificado" class="form-control" placeholder="Ej. ART-2026-99120"></div>
        <div class="field"><label>Apto de Reintegro</label>
          <select name="apto_reintegro" class="form-control">
            <option value="PENDIENTE">Pendiente</option>
            <option value="APTO">Apto sin restricciones</option>
            <option value="APTO_CON_RESTRICCIONES">Apto con restricciones / tareas livianas</option>
            <option value="PRORROGA">Prórroga médica</option>
          </select>
        </div>
        <div class="field full-span"><label>Diagnóstico / Resumen</label><input name="diagnostico_resumen" class="form-control" placeholder="Resumen clínico o motivo administrativo"></div>
        <div class="field full-span"><label>Observaciones</label><input name="observaciones" class="form-control" placeholder="Seguimiento de controles o restricciones de carga"></div>
        <div class="field full-span">
          <label class="check-item"><input type="checkbox" name="certificado_entregado" value="1"> Certificado médico ya entregado en RRHH</label>
          <label class="check-item"><input type="checkbox" name="poblar_asistencia" value="1" checked> Poblar automáticamente el parte diario de asistencia en este rango</label>
        </div>
        <div class="field full-span" style="flex-direction:row; justify-content:flex-end; gap:8px;">
          <button type="button" class="btn btn-outline" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary">Guardar Novedad Médica</button>
        </div>
      </form>
    `);
    document.getElementById('btn-cancel-modal').addEventListener('click', closeModal);
    document.getElementById('med-modal-form').addEventListener('submit', async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = Object.fromEntries(fd.entries());
      body.certificado_entregado = fd.get('certificado_entregado') === '1';
      body.poblar_asistencia = fd.get('poblar_asistencia') === '1';
      try {
        await api('/api/rrhh/medicas', { method: 'POST', body: JSON.stringify(body) });
        notify('Novedad médica registrada y estado del legajo actualizado.');
        closeModal();
        await refreshAll();
      } catch (err) {
        notify(err.message, 'error');
      }
    });
  }

  /* ==================== 5. PRE-LIQUIDACIÓN, CONCEPTOS Y REGLAS ==================== */
  async function loadLiquidacion() {
    try {
      const p = new URLSearchParams({ periodo: appState.periodo });
      if (appState.sector) p.append('sector', appState.sector);
      const data = await api(`/api/rrhh/liquidacion?${p}`);
      appState.liquidacionCache = data;

      const t = data.totales;
      document.getElementById('liq-kpi-bruto').textContent = fmtMoney(t.total_bruto_remunerativo);
      document.getElementById('liq-kpi-horas').textContent =
        `${fmtDec(t.total_horas_normales)} hs norm · ${fmtDec(t.total_horas_extra_50 + t.total_horas_extra_100)} hs extra`;
      document.getElementById('liq-kpi-norem').textContent = fmtMoney(t.total_no_remunerativo);
      document.getElementById('liq-kpi-ded').textContent = fmtMoney(t.total_deducciones);
      document.getElementById('liq-kpi-pres').textContent = `Presentismo: ${t.con_presentismo} sí / ${t.sin_presentismo} no`;
      document.getElementById('liq-kpi-neto').textContent = fmtMoney(t.total_neto_a_pagar);
      document.getElementById('liq-kpi-costo').textContent = `Costo empresa: ${fmtMoney(t.total_costo_empresa)}`;

      const tbody = document.getElementById('liquidacion-body');
      tbody.innerHTML = data.liquidaciones.map(l => `
        <tr>
          <td><strong>${esc(l.legajo)}</strong> · ${esc(l.apellido_nombre)}</td>
          <td>${esc(l.sector)}<div class="text-muted">${esc(l.modalidad_pago)} · ${l.anios_antiguedad}a ant.</div></td>
          <td class="num mono">${l.dias_trabajados} / ${l.dias_licencia_paga} / <span class="${l.dias_injustificados > 0 ? 'text-danger' : ''}">${l.dias_injustificados}</span></td>
          <td class="num mono">${fmtDec(l.horas_normales)} / ${fmtDec(l.horas_extra_50)} / ${fmtDec(l.horas_extra_100)}</td>
          <td title="${esc(l.presentismo_motivo)}">
            ${l.gana_presentismo ? '<span class="badge badge-success">SÍ</span>' : '<span class="badge badge-danger">NO</span>'}
          </td>
          <td class="num">${fmtMoney(l.bruto_remunerativo)}</td>
          <td class="num">${fmtMoney(l.no_remunerativo)}</td>
          <td class="num text-danger">${fmtMoney(l.total_deducciones)}</td>
          <td class="num"><strong>${fmtMoney(l.neto_a_pagar)}</strong></td>
          <td class="num"><button class="btn btn-dark btn-xs" data-ver-recibo="${l.empleado_id}">Recibo</button></td>
        </tr>
      `).join('') || '<tr><td colspan="10" class="text-muted">Sin empleados para liquidar.</td></tr>';

      tbody.querySelectorAll('[data-ver-recibo]').forEach(b => {
        b.addEventListener('click', () => {
          const item = data.liquidaciones.find(x => x.empleado_id === Number(b.dataset.verRecibo));
          if (item) openReciboModal(item, data.periodo);
        });
      });
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  function openReciboModal(l, periodo) {
    openModal(`Simulación de Recibo de Haberes — ${l.legajo} (${periodo})`, `
      <div class="recibo-header">
        <div><span class="text-muted">Empleado / CUIL</span><br><strong>${esc(l.apellido_nombre)}</strong><br><span class="mono">${esc(l.cuil || '-')}</span></div>
        <div><span class="text-muted">Sector / Categoría</span><br><strong>${esc(l.sector)}</strong><br>${esc(l.puesto)} (${esc(l.convenio)})</div>
        <div><span class="text-muted">Base / Presentismo</span><br>Tarifa hora: <strong>${fmtMoneyFull(l.tarifa_hora)}</strong><br>${esc(l.presentismo_motivo)}</div>
      </div>

      <div class="table-wrap">
        <table class="data-table compact-table">
          <thead>
            <tr>
              <th>Cód.</th>
              <th>Concepto</th>
              <th class="num">Cant.</th>
              <th class="num">Haber Rem.</th>
              <th class="num">No Remun.</th>
              <th class="num">Deducción</th>
            </tr>
          </thead>
          <tbody>
            ${l.items.map(i => `
              <tr>
                <td class="mono">${esc(i.codigo)}</td>
                <td><strong>${esc(i.nombre)}</strong>${i.nota ? `<div class="text-muted">${esc(i.nota)}</div>` : ''}</td>
                <td class="num mono">${i.cantidad} ${esc(i.unidad)}</td>
                <td class="num">${i.tipo === 'HABER_REMUNERATIVO' ? fmtMoneyFull(i.importe) : ''}</td>
                <td class="num">${i.tipo === 'HABER_NO_REMUNERATIVO' ? fmtMoneyFull(i.importe) : ''}</td>
                <td class="num text-danger">${i.tipo === 'DEDUCCION' ? fmtMoneyFull(i.importe) : ''}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>

      <div class="recibo-totals">
        <div class="recibo-tot-box"><span>Bruto Remunerativo</span><strong>${fmtMoneyFull(l.bruto_remunerativo)}</strong></div>
        <div class="recibo-tot-box"><span>No Remunerativo</span><strong>${fmtMoneyFull(l.no_remunerativo)}</strong></div>
        <div class="recibo-tot-box"><span>Total Deducciones</span><strong class="text-danger">${fmtMoneyFull(l.total_deducciones)}</strong></div>
        <div class="recibo-tot-box neto"><span>Neto a Pagar</span><strong>${fmtMoneyFull(l.neto_a_pagar)}</strong></div>
      </div>
    `);
  }

  async function loadConceptos() {
    try {
      const rows = await api('/api/rrhh/conceptos');
      appState.conceptos = rows;
      const tbody = document.getElementById('conceptos-body');
      tbody.innerHTML = rows.map(c => `
        <tr>
          <td class="mono"><strong>${esc(c.codigo)}</strong></td>
          <td><strong>${esc(c.nombre)}</strong><div class="text-muted">${esc(c.descripcion || '')}</div></td>
          <td><span class="badge ${c.tipo === 'DEDUCCION' ? 'badge-danger' : c.tipo === 'HABER_NO_REMUNERATIVO' ? 'badge-blue' : 'badge-success'}">${esc(c.tipo.replace(/_/g, ' '))}</span></td>
          <td class="mono">${esc(c.forma_calculo)}</td>
          <td class="num mono">${fmtDec(c.valor)}</td>
          <td>${esc(c.aplica_condicion)}</td>
          <td>${c.activo ? '<span class="badge badge-success">Activo</span>' : '<span class="badge badge-neutral">Inactivo</span>'}</td>
          <td class="num">
            <button class="btn btn-outline btn-xs" data-toggle-conc="${c.id}" data-active="${c.activo}">${c.activo ? 'Desactivar' : 'Activar'}</button>
            <button class="btn btn-secondary btn-xs" data-edit-conc="${c.id}">Editar</button>
          </td>
        </tr>
      `).join('');

      tbody.querySelectorAll('[data-toggle-conc]').forEach(b => {
        b.addEventListener('click', async () => {
          const next = Number(b.dataset.active) ? false : true;
          await api(`/api/rrhh/conceptos/${b.dataset.toggleConc}`, { method: 'PUT', body: JSON.stringify({ activo: next }) });
          notify('Estado del concepto actualizado. Nómina recalculada.');
          await loadConceptos();
          await loadLiquidacion();
        });
      });

      tbody.querySelectorAll('[data-edit-conc]').forEach(b => {
        b.addEventListener('click', () => {
          const c = rows.find(x => x.id === Number(b.dataset.editConc));
          if (c) openConceptoModal(c);
        });
      });
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  function openConceptoModal(conc = null) {
    const isEdit = Boolean(conc);
    const v = conc || {
      codigo: '', nombre: '', tipo: 'HABER_REMUNERATIVO',
      forma_calculo: 'MONTO_FIJO', valor: 0, aplica_condicion: 'SIEMPRE', activo: 1, descripcion: ''
    };
    openModal(isEdit ? `Editar Concepto ${v.codigo}` : 'Nuevo Concepto / Ítem de Liquidación', `
      <form id="conc-modal-form" class="form-grid-2">
        <div class="field"><label>Código *</label><input name="codigo" required class="form-control" value="${esc(v.codigo)}" placeholder="Ej. 220"></div>
        <div class="field"><label>Tipo *</label>
          <select name="tipo" class="form-control">
            <option value="HABER_REMUNERATIVO" ${v.tipo === 'HABER_REMUNERATIVO' ? 'selected' : ''}>Haber Remunerativo</option>
            <option value="HABER_NO_REMUNERATIVO" ${v.tipo === 'HABER_NO_REMUNERATIVO' ? 'selected' : ''}>Haber No Remunerativo</option>
            <option value="DEDUCCION" ${v.tipo === 'DEDUCCION' ? 'selected' : ''}>Deducción / Retención</option>
          </select>
        </div>
        <div class="field full-span"><label>Nombre del Concepto *</label><input name="nombre" required class="form-control" value="${esc(v.nombre)}" placeholder="Ej. Adicional Yacimiento / Premio Cero Accidentes"></div>
        <div class="field"><label>Forma de Cálculo *</label>
          <select name="forma_calculo" class="form-control">
            <option value="MONTO_FIJO" ${v.forma_calculo === 'MONTO_FIJO' ? 'selected' : ''}>Monto Fijo ($)</option>
            <option value="POR_DIA_TRABAJADO" ${v.forma_calculo === 'POR_DIA_TRABAJADO' ? 'selected' : ''}>Monto por Día Trabajado ($)</option>
            <option value="PORCENTAJE_BASICO" ${v.forma_calculo === 'PORCENTAJE_BASICO' ? 'selected' : ''}>% sobre Básico</option>
            <option value="PORCENTAJE_BRUTO" ${v.forma_calculo === 'PORCENTAJE_BRUTO' ? 'selected' : ''}>% sobre Bruto Remunerativo</option>
            <option value="MANUAL" ${v.forma_calculo === 'MANUAL' ? 'selected' : ''}>Carga Puntual por Legajo (Manual)</option>
            <option value="AUTO_HORAS" ${v.forma_calculo === 'AUTO_HORAS' ? 'selected' : ''}>Automático por Horas</option>
          </select>
        </div>
        <div class="field"><label>Valor / Porcentaje</label><input type="number" step="0.01" name="valor" class="form-control" value="${v.valor}"></div>
        <div class="field"><label>Condición de Aplicación</label>
          <select name="aplica_condicion" class="form-control">
            <option value="SIEMPRE" ${v.aplica_condicion === 'SIEMPRE' ? 'selected' : ''}>Siempre</option>
            <option value="SIN_INJUSTIFICADAS" ${v.aplica_condicion === 'SIN_INJUSTIFICADAS' ? 'selected' : ''}>Sólo si gana Presentismo</option>
            <option value="SOLO_NOCTURNO" ${v.aplica_condicion === 'SOLO_NOCTURNO' ? 'selected' : ''}>Sólo turno con hs nocturnas</option>
            <option value="MANUAL" ${v.aplica_condicion === 'MANUAL' ? 'selected' : ''}>Manual por novedad</option>
          </select>
        </div>
        <div class="field"><label>Descripción</label><input name="descripcion" class="form-control" value="${esc(v.descripcion)}"></div>
        <div class="field full-span" style="flex-direction:row; justify-content:flex-end; gap:8px;">
          <button type="button" class="btn btn-outline" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Actualizar Ítem' : 'Crear Ítem'}</button>
        </div>
      </form>
    `);
    document.getElementById('btn-cancel-modal').addEventListener('click', closeModal);
    document.getElementById('conc-modal-form').addEventListener('submit', async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        if (isEdit) await api(`/api/rrhh/conceptos/${conc.id}`, { method: 'PUT', body: JSON.stringify(body) });
        else await api('/api/rrhh/conceptos', { method: 'POST', body: JSON.stringify(body) });
        notify('Catálogo de conceptos actualizado.');
        closeModal();
        await loadConceptos();
        await loadLiquidacion();
      } catch (err) {
        notify(err.message, 'error');
      }
    });
  }

  function openNovedadPagoModal() {
    const empOpts = appState.empleados.map(e => `<option value="${e.id}">${esc(e.legajo)} — ${esc(e.apellido_nombre)}</option>`).join('');
    const concOpts = appState.conceptos.filter(c => c.activo).map(c => `<option value="${c.id}">[${esc(c.codigo)}] ${esc(c.nombre)} (${esc(c.tipo)})</option>`).join('');
    openModal('Cargar Novedad Puntual de Pago (Bono / Adelanto / Ítem)', `
      <form id="np-modal-form" class="form-grid-2">
        <div class="field full-span"><label>Empleado *</label><select name="empleado_id" required class="form-control">${empOpts}</select></div>
        <div class="field"><label>Período *</label><input type="month" name="periodo" required class="form-control" value="${esc(appState.periodo)}"></div>
        <div class="field"><label>Concepto / Ítem *</label><select name="concepto_id" required class="form-control">${concOpts}</select></div>
        <div class="field"><label>Importe ($) *</label><input type="number" step="100" name="monto_manual" required class="form-control" placeholder="Ej. 85000"></div>
        <div class="field"><label>Cantidad</label><input type="number" step="1" name="cantidad" class="form-control" value="1"></div>
        <div class="field full-span"><label>Observaciones / Justificación</label><input name="observaciones" class="form-control" placeholder="Ej. Premio productividad, adelanto autorizado, etc."></div>
        <div class="field full-span" style="flex-direction:row; justify-content:flex-end; gap:8px;">
          <button type="button" class="btn btn-outline" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary">Aplicar a Pre-Liquidación</button>
        </div>
      </form>
    `);
    document.getElementById('btn-cancel-modal').addEventListener('click', closeModal);
    document.getElementById('np-modal-form').addEventListener('submit', async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        await api('/api/rrhh/novedades-pago', { method: 'POST', body: JSON.stringify(body) });
        notify('Novedad imputada a la pre-liquidación.');
        closeModal();
        await loadLiquidacion();
        await loadReglasYNovedades();
      } catch (err) {
        notify(err.message, 'error');
      }
    });
  }

  async function loadReglasYNovedades() {
    try {
      const [reglas, novs] = await Promise.all([
        api('/api/rrhh/reglas'),
        api(`/api/rrhh/novedades-pago?periodo=${appState.periodo}`)
      ]);
      const form = document.getElementById('reglas-form');
      Object.entries(reglas).forEach(([k, v]) => {
        const input = form.elements.namedItem(k);
        if (input) input.value = v;
      });

      const tbody = document.getElementById('nov-pago-body');
      tbody.innerHTML = novs.map(n => `
        <tr>
          <td><strong>${esc(n.legajo)}</strong> · ${esc(n.apellido_nombre)}</td>
          <td><span class="mono">[${esc(n.concepto_codigo)}]</span> ${esc(n.concepto_nombre)}</td>
          <td class="num"><strong>${fmtMoney(n.monto_manual)}</strong></td>
          <td>${esc(n.observaciones || '')}</td>
          <td class="num"><button class="btn btn-danger-outline btn-xs" data-del-np="${n.id}">×</button></td>
        </tr>
      `).join('') || '<tr><td colspan="5" class="text-muted">Sin novedades puntuales cargadas en este período.</td></tr>';

      tbody.querySelectorAll('[data-del-np]').forEach(b => {
        b.addEventListener('click', async () => {
          await api(`/api/rrhh/novedades-pago/${b.dataset.delNp}`, { method: 'DELETE' });
          notify('Novedad eliminada.');
          await loadReglasYNovedades();
          await loadLiquidacion();
        });
      });
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  /* ==================== 6. CONTROL DE PRODUCCIÓN ==================== */
  async function loadProduccion() {
    try {
      const lineas = await api('/api/reportes/lineas');
      const sel = document.getElementById('prod-linea');
      const curLinea = sel.value;
      sel.innerHTML = '<option value="">Todas</option>' + lineas.map(l => `<option value="${esc(l)}">${esc(l)}</option>`).join('');
      if (curLinea) sel.value = curLinea;

      const params = new URLSearchParams();
      const desde = document.getElementById('prod-desde').value;
      const hasta = document.getElementById('prod-hasta').value;
      if (desde) params.append('desde', desde);
      if (hasta) params.append('hasta', hasta);
      if (sel.value) params.append('linea', sel.value);

      const [m, det] = await Promise.all([
        api(`/api/reportes/metricas?${params}`),
        api(`/api/reportes/detalle?${params}&limit=50`)
      ]);

      document.getElementById('kpi-total-producido').textContent = fmtNum(m.total_producido);
      document.getElementById('kpi-total-registros').textContent = `${fmtNum(m.total_registros)} lotes registrados`;
      document.getElementById('kpi-pct-defectuoso').textContent = `${m.porcentaje_defectuoso.toFixed(2)}%`;
      document.getElementById('kpi-total-defectuoso').textContent = `${fmtNum(m.total_defectuoso)} unidades defectuosas`;

      document.getElementById('kpi-turnos-list').innerHTML = m.produccion_por_turno.map(t =>
        `<div class="breakdown-row"><span>${esc(t.turno)}</span><span>${fmtNum(t.total_producido)} u (${t.pct_defectuoso}%)</span></div>`
      ).join('') || '<span class="text-muted">Sin datos</span>';

      document.getElementById('kpi-productos-list').innerHTML = m.top_productos.map((p, i) =>
        `<div class="breakdown-row"><span>${i + 1}. ${esc(p.producto)}</span><span>${fmtNum(p.total_producido)} u</span></div>`
      ).join('') || '<span class="text-muted">Sin datos</span>';

      renderProdCharts(m);

      document.getElementById('prod-table-hint').textContent = `Mostrando ${det.length} registros recientes`;
      document.getElementById('prod-table-body').innerHTML = det.map(r => {
        const rate = r.cantidad_producida > 0 ? ((r.cantidad_defectuosa / r.cantidad_producida) * 100).toFixed(2) : '0.00';
        const cls = rate > 4 ? 'badge-danger' : rate > 2 ? 'badge-amber' : 'badge-success';
        return `
          <tr>
            <td class="mono">${esc(r.fecha)}</td>
            <td>${esc(r.turno)}</td>
            <td>${esc(r.linea)}</td>
            <td><strong>${esc(r.producto)}</strong></td>
            <td class="num mono">${fmtNum(r.cantidad_producida)}</td>
            <td class="num mono ${r.cantidad_defectuosa > 0 ? 'text-danger' : ''}">${fmtNum(r.cantidad_defectuosa)}</td>
            <td class="num"><span class="badge ${cls}">${rate}%</span></td>
            <td>${esc(r.operario)}</td>
          </tr>
        `;
      }).join('') || '<tr><td colspan="8" class="text-muted">Sin registros de producción.</td></tr>';
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  function renderProdCharts(m) {
    if (appState.charts.evolucion) appState.charts.evolucion.destroy();
    appState.charts.evolucion = new Chart(document.getElementById('chart-evolucion').getContext('2d'), {
      type: 'bar',
      data: {
        labels: m.serie_temporal.map(s => s.fecha),
        datasets: [
          { label: 'Producidas', data: m.serie_temporal.map(s => s.total_producido), backgroundColor: '#1b365d', borderRadius: 2 },
          { label: 'Defectuosas', data: m.serie_temporal.map(s => s.total_defectuoso), backgroundColor: '#dc2626', borderRadius: 2 }
        ]
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true } } }
    });

    if (appState.charts.turnos) appState.charts.turnos.destroy();
    appState.charts.turnos = new Chart(document.getElementById('chart-turnos').getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: m.produccion_por_turno.map(t => t.turno),
        datasets: [{ data: m.produccion_por_turno.map(t => t.total_producido), backgroundColor: ['#0f172a', '#475569', '#94a3b8'] }]
      },
      options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom' } } }
    });
  }

  /* ==================== 7. SEGURIDAD, USUARIOS Y AUDITORÍA ==================== */
  async function loadSeguridad() {
    if (appState.user?.rol !== 'ADMIN') return;
    try {
      const [users, audit] = await Promise.all([
        api('/api/auth/users'),
        api('/api/auth/audit?limit=80')
      ]);

      const uBody = document.getElementById('seg-users-body');
      uBody.innerHTML = users.map(u => {
        const isLocked = u.locked_until && new Date(u.locked_until).getTime() > Date.now();
        const estadoHtml = !u.activo
          ? '<span class="badge badge-neutral">Inactivo</span>'
          : isLocked
          ? '<span class="badge badge-danger">Bloqueado</span>'
          : '<span class="badge badge-success">Activo</span>';
        const rolBadge = u.rol === 'ADMIN' ? 'badge-slate' : u.rol === 'RRHH' ? 'badge-blue' : 'badge-neutral';
        return `
          <tr>
            <td class="mono"><strong>${esc(u.username)}</strong></td>
            <td>${esc(u.nombre_completo)}</td>
            <td><span class="badge ${rolBadge}">${esc(u.rol)}</span></td>
            <td>${estadoHtml}</td>
            <td class="num mono">${u.failed_attempts || 0}</td>
            <td class="mono">${esc(u.last_login_at || '—')}</td>
            <td class="num">
              ${isLocked ? `<button class="btn btn-outline btn-xs" data-unlock-user="${u.id}">Desbloquear</button>` : ''}
              <button class="btn btn-secondary btn-xs" data-reset-user="${u.id}" data-uname="${esc(u.username)}">Reset Clave</button>
              ${u.id !== appState.user.id ? `<button class="btn btn-outline btn-xs" data-toggle-user="${u.id}" data-active="${u.activo}">${u.activo ? 'Desactivar' : 'Activar'}</button>` : ''}
            </td>
          </tr>
        `;
      }).join('');

      uBody.querySelectorAll('[data-unlock-user]').forEach(b => {
        b.addEventListener('click', async () => {
          try {
            await api(`/api/auth/users/${b.dataset.unlockUser}`, {
              method: 'PUT',
              body: JSON.stringify({ unlock: true })
            });
            notify('Cuenta desbloqueada.');
            loadSeguridad();
          } catch (err) {
            notify(err.message, 'error');
          }
        });
      });

      uBody.querySelectorAll('[data-toggle-user]').forEach(b => {
        b.addEventListener('click', async () => {
          try {
            const nextActivo = Number(b.dataset.active) ? false : true;
            await api(`/api/auth/users/${b.dataset.toggleUser}`, {
              method: 'PUT',
              body: JSON.stringify({ activo: nextActivo })
            });
            notify(nextActivo ? 'Usuario activado.' : 'Usuario desactivado y sesiones revocadas.');
            loadSeguridad();
          } catch (err) {
            notify(err.message, 'error');
          }
        });
      });

      uBody.querySelectorAll('[data-reset-user]').forEach(b => {
        b.addEventListener('click', () => openResetPasswordModal(Number(b.dataset.resetUser), b.dataset.uname));
      });

      const aBody = document.getElementById('seg-audit-body');
      const alertActions = new Set(['LOGIN_FAIL', 'LOGIN_LOCKED', 'LOGIN_LOCKED_BLOCK', 'CSRF_BLOCKED', 'ACCESS_DENIED', 'PASSWORD_CHANGE_FAIL']);
      const okActions = new Set(['LOGIN_OK', 'SYSTEM_INIT', 'IMPORT_COMMIT', 'USER_CREATE']);
      aBody.innerHTML = audit.map(row => {
        const cls = alertActions.has(row.accion) ? 'badge-danger' : okActions.has(row.accion) ? 'badge-success' : 'badge-slate';
        return `
          <tr>
            <td class="mono">${esc(row.created_at)}</td>
            <td class="mono"><strong>${esc(row.usuario)}</strong></td>
            <td>${esc(row.rol || '—')}</td>
            <td><span class="badge ${cls}">${esc(row.accion)}</span></td>
            <td>${esc(row.detalle || '')}</td>
            <td class="mono">${esc(row.ip || '')}</td>
          </tr>
        `;
      }).join('') || '<tr><td colspan="6" class="text-muted">Sin eventos registrados.</td></tr>';
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  function openNewUserModal() {
    openModal('Alta de Nuevo Usuario', `
      <form id="user-create-form" class="form-grid-2">
        <div class="field"><label>Usuario *</label><input name="username" required class="form-control" placeholder="ej. analista2" pattern="[a-zA-Z0-9._-]{3,32}"></div>
        <div class="field"><label>Rol *</label>
          <select name="rol" class="form-control">
            <option value="RRHH">RRHH (Personal, Médico y Nómina)</option>
            <option value="SUPERVISOR">SUPERVISOR (Planta y Asistencia)</option>
            <option value="ADMIN">ADMIN (Control Total y Seguridad)</option>
          </select>
        </div>
        <div class="field full-span"><label>Nombre Completo *</label><input name="nombre_completo" required class="form-control" placeholder="Nombre y Apellido"></div>
        <div class="field full-span"><label>Contraseña Inicial * (mín. 8 caracteres, letra y número)</label><input type="password" name="password" required minlength="8" class="form-control"></div>
        <div class="field full-span" style="flex-direction:row; justify-content:flex-end; gap:8px;">
          <button type="button" class="btn btn-outline" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary">Crear Usuario</button>
        </div>
      </form>
    `);
    document.getElementById('btn-cancel-modal').addEventListener('click', closeModal);
    document.getElementById('user-create-form').addEventListener('submit', async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        await api('/api/auth/users', { method: 'POST', body: JSON.stringify(body) });
        notify(`Usuario "${body.username}" creado correctamente.`);
        closeModal();
        loadSeguridad();
      } catch (err) {
        notify(err.message, 'error');
      }
    });
  }

  function openResetPasswordModal(userId, username) {
    openModal(`Resetear Contraseña — ${username}`, `
      <form id="user-reset-form" class="form-grid-2">
        <div class="field full-span"><label>Nueva Contraseña * (mín. 8 caracteres, letra y número)</label><input type="password" name="new_password" required minlength="8" class="form-control"></div>
        <div class="field full-span" style="flex-direction:row; justify-content:flex-end; gap:8px;">
          <button type="button" class="btn btn-outline" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary">Actualizar Clave</button>
        </div>
      </form>
    `);
    document.getElementById('btn-cancel-modal').addEventListener('click', closeModal);
    document.getElementById('user-reset-form').addEventListener('submit', async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        await api(`/api/auth/users/${userId}`, { method: 'PUT', body: JSON.stringify(body) });
        notify(`Contraseña de "${username}" actualizada y sesiones revocadas.`);
        closeModal();
        loadSeguridad();
      } catch (err) {
        notify(err.message, 'error');
      }
    });
  }

  function openChangePasswordModal() {
    openModal('Cambiar mi Contraseña', `
      <form id="change-pass-form" class="form-grid-2">
        <div class="field full-span"><label>Contraseña Actual *</label><input type="password" name="current_password" required class="form-control" autocomplete="current-password"></div>
        <div class="field full-span"><label>Nueva Contraseña * (mín. 8 caracteres, letra y número)</label><input type="password" name="new_password" required minlength="8" class="form-control" autocomplete="new-password"></div>
        <div class="field full-span" style="flex-direction:row; justify-content:flex-end; gap:8px;">
          <button type="button" class="btn btn-outline" id="btn-cancel-modal">Cancelar</button>
          <button type="submit" class="btn btn-primary">Guardar Nueva Clave</button>
        </div>
      </form>
    `);
    document.getElementById('btn-cancel-modal').addEventListener('click', closeModal);
    document.getElementById('change-pass-form').addEventListener('submit', async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        await api('/api/auth/change-password', { method: 'POST', body: JSON.stringify(body) });
        notify('Contraseña actualizada correctamente.');
        closeModal();
      } catch (err) {
        notify(err.message, 'error');
      }
    });
  }

  async function enterApp(user, csrfToken) {
    appState.user = user;
    appState.csrfToken = csrfToken;
    window.AppCsrfToken = csrfToken;

    document.getElementById('user-name').textContent = user.nombre_completo || user.username;
    document.getElementById('user-role').textContent = user.rol;
    applyRoleVisibility(user.rol);

    document.getElementById('auth-screen').classList.add('hidden');
    document.getElementById('app-shell').classList.remove('hidden');

    if (!appState.initialized) {
      appState.initialized = true;
      window.SmartImporter.init();
    } else {
      window.SmartImporter.loadHistoryAndProfiles();
    }

    switchView('resumen');
    await loadSectores();
    await loadEmpleadosCache();
    await loadConceptosCache();
    await loadResumenEjecutivo();
  }

  /* ==================== INICIALIZACIÓN ==================== */
  document.addEventListener('DOMContentLoaded', async () => {
    document.getElementById('global-periodo').value = appState.periodo;

    document.getElementById('login-form').addEventListener('submit', async e => {
      e.preventDefault();
      const btn = document.getElementById('btn-login-submit');
      const errBox = document.getElementById('login-error');
      errBox.classList.add('hidden');
      btn.disabled = true;
      btn.textContent = 'Verificando credenciales...';

      const username = document.getElementById('login-username').value.trim();
      const password = document.getElementById('login-password').value;

      try {
        const data = await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username, password })
        });
        document.getElementById('login-password').value = '';
        await enterApp(data.user, data.csrfToken);
        notify(`Bienvenido, ${data.user.nombre_completo}.`);
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Ingresar al Sistema';
      }
    });

    document.getElementById('btn-logout').addEventListener('click', async () => {
      try {
        await api('/api/auth/logout', { method: 'POST' });
      } catch (_) {}
      showAuthScreen('');
    });

    document.getElementById('btn-change-password').addEventListener('click', openChangePasswordModal);
    document.getElementById('btn-new-user').addEventListener('click', openNewUserModal);
    document.getElementById('btn-refresh-audit').addEventListener('click', loadSeguridad);

    document.querySelectorAll('.nav-item').forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    document.getElementById('btn-toggle-sidebar').addEventListener('click', () => {
      document.getElementById('sidebar').classList.toggle('open');
    });

    document.getElementById('btn-top-import').addEventListener('click', () => switchView('importador'));

    document.getElementById('global-periodo').addEventListener('change', e => {
      appState.periodo = e.target.value;
      refreshAll();
    });

    document.getElementById('global-sector').addEventListener('change', e => {
      appState.sector = e.target.value;
      refreshAll();
    });

    // Subtabs Asistencia / Médico
    document.querySelectorAll('[data-asis-tab]').forEach(b => {
      b.addEventListener('click', () => {
        const t = b.dataset.asisTab;
        document.querySelectorAll('[data-asis-tab]').forEach(x => x.classList.toggle('active', x === b));
        document.getElementById('asis-pane-parte').classList.toggle('hidden', t !== 'parte');
        document.getElementById('asis-pane-medicas').classList.toggle('hidden', t !== 'medicas');
      });
    });

    // Subtabs Pre-Liquidación
    document.querySelectorAll('[data-liq-tab]').forEach(b => {
      b.addEventListener('click', () => {
        const t = b.dataset.liqTab;
        document.querySelectorAll('[data-liq-tab]').forEach(x => x.classList.toggle('active', x === b));
        ['nomina', 'conceptos', 'reglas'].forEach(p => {
          document.getElementById(`liq-pane-${p}`).classList.toggle('hidden', p !== t);
        });
      });
    });

    // Modal close
    document.getElementById('modal-close').addEventListener('click', closeModal);
    document.getElementById('modal-backdrop').addEventListener('click', e => {
      if (e.target.id === 'modal-backdrop') closeModal();
    });

    // Botones Personal
    ['emp-search', 'emp-filter-sector', 'emp-filter-estado', 'emp-filter-modalidad'].forEach(id => {
      document.getElementById(id).addEventListener(id === 'emp-search' ? 'input' : 'change', loadEmpleados);
    });
    document.getElementById('btn-new-empleado').addEventListener('click', () => openEmpleadoFormModal());
    document.getElementById('btn-export-personal').addEventListener('click', () => {
      window.location.href = '/api/rrhh/empleados-exportar';
    });

    // Botones Asistencia & Médico
    ['asis-search', 'asis-filter-turno', 'asis-filter-estado'].forEach(id => {
      document.getElementById(id).addEventListener(id === 'asis-search' ? 'input' : 'change', loadAsistencia);
    });
    document.getElementById('btn-new-asistencia').addEventListener('click', openAsistenciaModal);
    ['med-filter-estado', 'med-filter-tipo'].forEach(id => {
      document.getElementById(id).addEventListener('change', loadMedicas);
    });
    document.getElementById('btn-new-medica').addEventListener('click', openMedicaModal);

    // Botones Pre-Liquidación
    const exportLiq = () => {
      const p = new URLSearchParams({ periodo: appState.periodo });
      if (appState.sector) p.append('sector', appState.sector);
      window.location.href = `/api/rrhh/liquidacion/exportar?${p}`;
    };
    document.getElementById('btn-exec-export-liq').addEventListener('click', exportLiq);
    document.getElementById('btn-export-liq').addEventListener('click', exportLiq);
    document.getElementById('btn-new-concepto').addEventListener('click', () => openConceptoModal());
    document.getElementById('btn-new-nov-pago').addEventListener('click', openNovedadPagoModal);
    document.getElementById('btn-new-nov-pago-2').addEventListener('click', openNovedadPagoModal);

    document.getElementById('reglas-form').addEventListener('submit', async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        await api('/api/rrhh/reglas', { method: 'PUT', body: JSON.stringify(body) });
        notify('Reglas de liquidación guardadas y nómina recalculada.');
        await loadLiquidacion();
      } catch (err) {
        notify(err.message, 'error');
      }
    });

    // Producción
    document.getElementById('prod-filter-form').addEventListener('submit', e => { e.preventDefault(); loadProduccion(); });
    document.getElementById('btn-prod-reset').addEventListener('click', () => {
      document.getElementById('prod-filter-form').reset();
      loadProduccion();
    });
    document.getElementById('btn-prod-export').addEventListener('click', () => {
      const p = new URLSearchParams();
      if (document.getElementById('prod-desde').value) p.append('desde', document.getElementById('prod-desde').value);
      if (document.getElementById('prod-hasta').value) p.append('hasta', document.getElementById('prod-hasta').value);
      if (document.getElementById('prod-linea').value) p.append('linea', document.getElementById('prod-linea').value);
      window.location.href = `/api/reportes/exportar?${p}`;
    });
    document.getElementById('prod-upload-form').addEventListener('submit', async e => {
      e.preventDefault();
      const fi = document.getElementById('prod-file-input');
      if (!fi.files.length) return;
      const fd = new FormData();
      fd.append('archivo', fi.files[0]);
      try {
        const res = await api('/api/upload', { method: 'POST', body: fd });
        const box = document.getElementById('prod-upload-result');
        box.classList.remove('hidden');
        box.innerHTML = `<span class="badge ${res.resumen.rechazadas ? 'badge-amber' : 'badge-success'}">Procesadas: ${res.resumen.procesadas} · Rechazadas: ${res.resumen.rechazadas}</span>`;
        notify(`Producción: ${res.resumen.procesadas} filas importadas.`);
        fi.value = '';
        loadProduccion();
      } catch (err) {
        notify(err.message, 'error');
      }
    });

    try {
      const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
      const data = await res.json();
      if (data.authenticated && data.user) {
        await enterApp(data.user, data.csrfToken);
      } else {
        showAuthScreen('');
      }
    } catch (_) {
      showAuthScreen('');
    }
  });
})();
