// Módulo cliente del Importador Inteligente de Planillas Desordenadas (Excel / CSV)
window.SmartImporter = (() => {
  const state = {
    token: null,
    filename: '',
    analysis: null,
    mapping: {},
    overrides: {},
    profiles: [],
    activeTab: 'errors'
  };

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function init() {
    const dropzone = document.getElementById('smart-dropzone');
    const fileInput = document.getElementById('smart-file-input');

    fileInput.addEventListener('change', () => {
      if (fileInput.files.length > 0) uploadAndAnalyze(fileInput.files[0]);
    });

    ['dragenter', 'dragover'].forEach(ev => {
      dropzone.addEventListener(ev, e => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });
    });

    ['dragleave', 'drop'].forEach(ev => {
      dropzone.addEventListener(ev, e => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
      });
    });

    dropzone.addEventListener('drop', e => {
      if (e.dataTransfer.files.length > 0) {
        uploadAndAnalyze(e.dataTransfer.files[0]);
      }
    });

    document.querySelectorAll('[data-load-sample]').forEach(btn => {
      btn.addEventListener('click', () => loadSample(btn.dataset.loadSample));
    });

    document.getElementById('smart-destino').addEventListener('change', () => {
      state.mapping = null;
      state.overrides = {};
      reanalyze({ resetHeader: true });
    });

    document.getElementById('smart-sheet').addEventListener('change', () => {
      state.mapping = null;
      state.overrides = {};
      reanalyze({ resetHeader: true });
    });

    document.getElementById('smart-header-row').addEventListener('change', () => {
      state.mapping = null;
      reanalyze();
    });

    ['smart-dup-policy', 'smart-consolidate-all', 'smart-fill-down', 'smart-auto-create'].forEach(id => {
      document.getElementById(id).addEventListener('change', () => reanalyze());
    });

    document.getElementById('btn-smart-reanalyze').addEventListener('click', () => reanalyze());

    document.getElementById('smart-profile-select').addEventListener('change', e => {
      const id = Number(e.target.value);
      const prof = state.profiles.find(p => p.id === id);
      if (!prof || !state.analysis) return;
      document.getElementById('smart-destino').value = prof.destino;
      document.getElementById('smart-fill-down').checked = Boolean(prof.config.fillDown);
      document.getElementById('smart-consolidate-all').checked = Boolean(prof.config.consolidateAllSheets);
      state.mapping = { ...(prof.config.mapping || {}) };
      reanalyze();
      window.AppNotify(`Perfil "${prof.nombre}" aplicado.`);
    });

    document.querySelectorAll('[data-smart-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.smartTab));
    });

    document.getElementById('btn-smart-cancel').addEventListener('click', resetWizard);
    document.getElementById('btn-smart-commit').addEventListener('click', commitImport);

    loadHistoryAndProfiles();
  }

  async function smartFetch(url, opts = {}) {
    const method = String(opts.method || 'GET').toUpperCase();
    const headers = { ...(opts.headers || {}) };
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && window.AppCsrfToken) {
      headers['X-CSRF-Token'] = window.AppCsrfToken;
    }
    const res = await fetch(url, { credentials: 'same-origin', ...opts, headers });
    if (res.status === 401 && window.AppOnUnauthorized) {
      window.AppOnUnauthorized();
      throw new Error('Sesión expirada. Iniciá sesión nuevamente.');
    }
    return res;
  }

  async function loadHistoryAndProfiles() {
    try {
      const [histRes, profRes] = await Promise.all([
        smartFetch('/api/import/historial'),
        smartFetch('/api/import/perfiles')
      ]);
      if (!histRes.ok || !profRes.ok) return;
      const hist = await histRes.json();
      state.profiles = await profRes.json();

      renderProfilesDropdown();
      renderHistory(hist);
    } catch (err) {
      console.error('Error cargando historial/perfiles:', err);
    }
  }

  function renderProfilesDropdown() {
    const sel = document.getElementById('smart-profile-select');
    const prev = sel.value;
    sel.innerHTML = '<option value="">Aplicar perfil guardado...</option>';
    state.profiles.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = `${p.nombre} (${p.destino})`;
      sel.appendChild(opt);
    });
    if (prev) sel.value = prev;
  }

  function renderHistory(rows) {
    const tbody = document.getElementById('import-history-body');
    if (!rows || rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="text-muted">Sin importaciones registradas aún.</td></tr>';
      return;
    }
    tbody.innerHTML = rows.map(r => `
      <tr>
        <td class="mono">${esc(r.created_at || '')}</td>
        <td><strong>${esc(r.archivo)}</strong></td>
        <td><span class="badge badge-slate">${esc(r.destino)}</span></td>
        <td>${esc(r.hojas_procesadas || '-')}</td>
        <td class="num">F.${r.fila_encabezado}</td>
        <td class="num text-success"><strong>${r.insertadas}</strong></td>
        <td class="num">${r.actualizadas}</td>
        <td class="num ${r.rechazadas > 0 ? 'text-danger' : ''}">${r.rechazadas}</td>
      </tr>
    `).join('');
  }

  async function uploadAndAnalyze(file) {
    const label = document.getElementById('smart-dropzone-label');
    label.textContent = `Analizando "${file.name}"...`;

    const fd = new FormData();
    fd.append('archivo', file);

    try {
      const res = await smartFetch('/api/import/analyze', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al analizar planilla');

      state.token = data.token;
      state.filename = data.filename;
      state.overrides = {};
      state.mapping = { ...data.mapping };
      applyAnalysisToUI(data);
      label.textContent = `Archivo activo: ${data.filename} (arrastrá otro para reemplazar)`;
      window.AppNotify(`Planilla "${data.filename}" analizada: encabezado detectado en fila ${data.headerRow}.`);
    } catch (err) {
      label.textContent = 'Arrastrá cualquier planilla Excel (.xlsx, .xls, .csv) o hacé clic para elegir';
      window.AppNotify(err.message, 'error');
    }
  }

  async function loadSample(sampleId) {
    try {
      const res = await smartFetch(`/api/import/load-sample/${sampleId}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo cargar el ejemplo');

      state.token = data.token;
      state.filename = data.filename;
      state.overrides = {};
      state.mapping = { ...data.mapping };
      if (data.appliedDefaults) {
        document.getElementById('smart-fill-down').checked = Boolean(data.appliedDefaults.fillDown);
        document.getElementById('smart-consolidate-all').checked = Boolean(data.appliedDefaults.consolidateAllSheets);
      }
      applyAnalysisToUI(data);
      document.getElementById('smart-dropzone-label').textContent = `Ejemplo cargado: ${data.filename}`;
      window.AppNotify(`Ejemplo "${data.filename}" cargado para auditoría interactiva.`);
    } catch (err) {
      window.AppNotify(err.message, 'error');
    }
  }

  function gatherOptions(opts = {}) {
    return {
      token: state.token,
      destino: document.getElementById('smart-destino').value,
      sheetName: document.getElementById('smart-sheet').value,
      headerRow: opts.resetHeader ? undefined : Number(document.getElementById('smart-header-row').value || 1),
      mapping: state.mapping,
      fillDown: document.getElementById('smart-fill-down').checked,
      consolidateAllSheets: document.getElementById('smart-consolidate-all').checked,
      duplicatePolicy: document.getElementById('smart-dup-policy').value,
      autoCreateEmployees: document.getElementById('smart-auto-create').checked,
      overrides: state.overrides
    };
  }

  async function reanalyze(opts = {}) {
    if (!state.token) return;
    try {
      const res = await smartFetch('/api/import/reanalyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(gatherOptions(opts))
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al reanalizar');

      state.mapping = { ...data.mapping };
      applyAnalysisToUI(data);
    } catch (err) {
      window.AppNotify(err.message, 'error');
    }
  }

  function applyAnalysisToUI(data) {
    state.analysis = data;
    document.getElementById('smart-wizard').classList.remove('hidden');

    document.getElementById('smart-file-meta').textContent =
      `Archivo: ${data.filename} · ${data.sheets.length} hoja(s) · Encabezado detectado: Fila ${data.autoDetectedHeaderRow}`;

    document.getElementById('smart-destino').value = data.destino;
    document.getElementById('smart-header-row').value = data.headerRow;

    const sheetSel = document.getElementById('smart-sheet');
    sheetSel.innerHTML = data.sheets.map(s =>
      `<option value="${esc(s.name)}" ${s.name === data.selectedSheet ? 'selected' : ''}>${esc(s.name)} (${s.nonEmptyCount} filas)</option>`
    ).join('');

    renderRawTable(data.rawTopRows, data.headerRow);
    renderMappingGrid(data.mappingDetails, data.schemaFields);
    renderAuditSummary(data);
    renderErrorsTab(data);
    renderWarningsTab(data);
    renderValidTab(data);

    // Si no hay errores, enfocar vista previa limpia automáticamente
    if (data.invalidRows.length === 0 && state.activeTab === 'errors') {
      switchTab('valid');
    } else {
      switchTab(state.activeTab);
    }
  }

  function renderRawTable(rows, activeHeaderRow) {
    const tbl = document.getElementById('smart-raw-table');
    if (!rows || !rows.length) {
      tbl.innerHTML = '';
      return;
    }
    const maxCols = Math.max(...rows.map(r => r.cells.length), 1);
    const head = `<thead><tr><th>Fila</th>${Array.from({ length: maxCols }, (_, i) => `<th>Col ${i + 1}</th>`).join('')}</tr></thead>`;
    const body = rows.map(r => `
      <tr class="raw-row-clickable ${r.rowNumber === activeHeaderRow ? 'raw-row-header' : ''}" data-pick-header="${r.rowNumber}" title="Clic para usar la fila ${r.rowNumber} como encabezados">
        <td class="mono"><strong>#${r.rowNumber}</strong></td>
        ${Array.from({ length: maxCols }, (_, i) => `<td>${esc(r.cells[i] || '')}</td>`).join('')}
      </tr>
    `).join('');
    tbl.innerHTML = `${head}<tbody>${body}</tbody>`;

    tbl.querySelectorAll('[data-pick-header]').forEach(tr => {
      tr.addEventListener('click', () => {
        document.getElementById('smart-header-row').value = tr.dataset.pickHeader;
        state.mapping = null;
        reanalyze();
      });
    });
  }

  function renderMappingGrid(details, schemaFields) {
    const grid = document.getElementById('smart-mapping-grid');
    grid.innerHTML = details.map((d, idx) => {
      const badgeClass = d.confidence === 'exact' ? 'badge-success'
        : d.confidence === 'suggested' ? 'badge-blue'
        : d.confidence === 'custom' ? 'badge-slate'
        : 'badge-neutral';
      const badgeLabel = d.confidence === 'exact' ? 'Auto'
        : d.confidence === 'suggested' ? 'Sugerido'
        : d.confidence === 'custom' ? 'Manual'
        : 'Ignorada';

      const optionsHtml = [
        '<option value="">— Ignorar columna —</option>',
        ...schemaFields.map(f =>
          `<option value="${esc(f.key)}" ${d.field === f.key ? 'selected' : ''}>${esc(f.label)}${f.required ? ' *' : ''}</option>`
        )
      ].join('');

      return `
        <div class="map-card">
          <div class="map-card-top">
            <span class="map-raw-name">${esc(d.rawHeader)}</span>
            <span class="badge ${badgeClass}">${badgeLabel}</span>
          </div>
          <select class="form-control map-select" data-raw-col="${esc(d.rawHeader)}" id="map-col-${idx}">
            ${optionsHtml}
          </select>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('.map-select').forEach(sel => {
      sel.addEventListener('change', () => {
        state.mapping[sel.dataset.rawCol] = sel.value;
        reanalyze();
      });
    });
  }

  function renderAuditSummary(data) {
    const s = data.summary;
    document.getElementById('smart-summary-line').textContent =
      `Hojas procesadas: ${s.hojasProcesadas.join(', ')} · Filas de totales/ruido ignoradas automáticamente: ${s.filasRuidoOmitidas}`;

    document.getElementById('smart-summary-pills').innerHTML = `
      <span class="badge badge-slate">Leídas: ${s.totalFilas}</span>
      <span class="badge badge-success">Válidas: ${s.validas}</span>
      <span class="badge badge-amber">Advertencias: ${s.advertencias}</span>
      <span class="badge badge-danger">Rechazadas: ${s.rechazadas}</span>
    `;

    document.getElementById('cnt-err').textContent = s.rechazadas;
    document.getElementById('cnt-warn').textContent = s.advertencias;
    document.getElementById('cnt-ok').textContent = s.validas;

    const btnCommit = document.getElementById('btn-smart-commit');
    btnCommit.disabled = s.validas === 0;
    btnCommit.textContent = `Confirmar e Importar ${s.validas} Registro(s) Válido(s)`;
  }

  function renderErrorsTab(data) {
    const pane = document.getElementById('smart-tab-errors');
    if (!data.invalidRows.length) {
      pane.innerHTML = '<div class="text-success" style="padding: 0.75rem 0; font-weight:600;">No hay errores bloqueantes. Todos los registros están listos para importar.</div>';
      return;
    }

    const editableFields = data.destino === 'RRHH_ASISTENCIA'
      ? ['legajo', 'fecha', 'horas_normales', 'horas_extra_50', 'estado_dia']
      : data.destino === 'PRODUCCION'
      ? ['fecha', 'linea', 'producto', 'cantidad_producida', 'cantidad_defectuosa', 'operario']
      : ['legajo', 'apellido_nombre', 'sector'];

    const rowsHtml = data.invalidRows.map(err => {
      const inputs = editableFields.map(f => {
        const currentVal = (state.overrides[err.rowKey] && state.overrides[err.rowKey][f] !== undefined)
          ? state.overrides[err.rowKey][f]
          : (err.datosParseados[f] ?? '');
        return `
          <div style="display:inline-flex; flex-direction:column; margin-right:6px; margin-bottom:4px;">
            <span style="font-size:10px; color:#64748b;">${esc(f)}</span>
            <input class="inline-edit-input" data-err-key="${esc(err.rowKey)}" data-err-field="${esc(f)}" value="${esc(currentVal)}">
          </div>
        `;
      }).join('');

      return `
        <tr>
          <td class="mono"><strong>${esc(err.hoja)}</strong><br>Fila ${err.fila}</td>
          <td class="text-danger">${err.errores.map(e => `• ${esc(e)}`).join('<br>')}</td>
          <td>${inputs}</td>
          <td><button class="btn btn-dark btn-xs" data-apply-fix="${esc(err.rowKey)}">Revalidar</button></td>
        </tr>
      `;
    }).join('');

    pane.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Ubicación</th>
              <th>Motivo de Rechazo</th>
              <th>Corrección Rápida (Inline)</th>
              <th>Acción</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    pane.querySelectorAll('[data-apply-fix]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.applyFix;
        const patch = {};
        pane.querySelectorAll(`[data-err-key="${CSS.escape(key)}"]`).forEach(inp => {
          patch[inp.dataset.errField] = inp.value;
        });
        state.overrides[key] = { ...(state.overrides[key] || {}), ...patch };
        reanalyze();
      });
    });
  }

  function renderWarningsTab(data) {
    const pane = document.getElementById('smart-tab-warnings');
    if (!data.warnings.length) {
      pane.innerHTML = '<div class="text-muted" style="padding: 0.75rem 0;">Sin advertencias operativas en este lote.</div>';
      return;
    }
    pane.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Hoja / Fila</th><th>Referencia</th><th>Observación Detectada</th></tr></thead>
          <tbody>
            ${data.warnings.map(w => `
              <tr>
                <td class="mono">${esc(w.hoja)} · F.${w.fila}</td>
                <td><strong>${esc(w.resumen)}</strong></td>
                <td>${w.mensajes.map(m => `• ${esc(m)}`).join('<br>')}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderValidTab(data) {
    const pane = document.getElementById('smart-tab-valid');
    if (!data.validRows.length) {
      pane.innerHTML = '<div class="text-muted" style="padding: 0.75rem 0;">No hay filas válidas para previsualizar.</div>';
      return;
    }
    const sample = data.validRows.slice(0, 40);
    let cols = [];
    if (data.destino === 'RRHH_ASISTENCIA') {
      cols = ['hoja', 'legajo', 'apellido_nombre', 'fecha', 'turno', 'estado_dia', 'horas_normales', 'horas_extra_50', 'horas_extra_100', 'horas_nocturnas', 'observaciones'];
    } else if (data.destino === 'RRHH_PERSONAL') {
      cols = ['legajo', 'cuil', 'apellido_nombre', 'sector', 'puesto', 'modalidad_pago', 'valor_hora', 'sueldo_basico', 'estado_actual'];
    } else if (data.destino === 'RRHH_NOVEDADES') {
      cols = ['legajo', 'apellido_nombre', 'periodo', 'concepto_codigo', 'cantidad', 'monto_manual', 'observaciones'];
    } else {
      cols = ['fecha', 'turno', 'linea', 'producto', 'cantidad_producida', 'cantidad_defectuosa', 'operario'];
    }

    pane.innerHTML = `
      <div class="table-wrap">
        <table class="data-table compact-table">
          <thead><tr>${cols.map(c => `<th>${esc(c.replace(/_/g, ' '))}</th>`).join('')}</tr></thead>
          <tbody>
            ${sample.map(r => `<tr>${cols.map(c => `<td>${esc(r[c] ?? '')}</td>`).join('')}</tr>`).join('')}
          </tbody>
        </table>
      </div>
      ${data.validRows.length > 40 ? `<p class="text-muted mt-2">Mostrando las primeras 40 de ${data.validRows.length} filas listas para importar.</p>` : ''}
    `;
  }

  function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll('[data-smart-tab]').forEach(b => b.classList.toggle('active', b.dataset.smartTab === tab));
    ['errors', 'warnings', 'valid'].forEach(t => {
      document.getElementById(`smart-tab-${t}`).classList.toggle('hidden', t !== tab);
    });
  }

  async function commitImport() {
    if (!state.token) return;
    const btn = document.getElementById('btn-smart-commit');
    btn.disabled = true;
    btn.textContent = 'Persistiendo lote en SQLite...';

    try {
      const payload = {
        ...gatherOptions(),
        saveProfileName: document.getElementById('smart-save-profile').value.trim()
      };
      const res = await smartFetch('/api/import/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Fallo al confirmar importación');

      const r = data.resumen;
      const extraEmp = r.empleadosCreados ? ` · ${r.empleadosCreados} legajo(s) dado(s) de alta` : '';
      window.AppNotify(
        `Importación completada: ${r.insertadas} insertado(s), ${r.actualizadas || 0} actualizado(s), ${r.rechazadas} rechazado(s)${extraEmp}.`
      );
      resetWizard();
      await loadHistoryAndProfiles();
      if (window.AppRefreshAll) window.AppRefreshAll();
    } catch (err) {
      window.AppNotify(err.message, 'error');
      btn.disabled = false;
      btn.textContent = 'Confirmar e Importar Registros Válidos';
    }
  }

  function resetWizard() {
    state.token = null;
    state.analysis = null;
    state.overrides = {};
    state.mapping = {};
    document.getElementById('smart-wizard').classList.add('hidden');
    document.getElementById('smart-file-input').value = '';
    document.getElementById('smart-save-profile').value = '';
    document.getElementById('smart-dropzone-label').textContent =
      'Arrastrá cualquier planilla Excel (.xlsx, .xls, .csv) o hacé clic para elegir';
  }

  return { init, loadHistoryAndProfiles };
})();
