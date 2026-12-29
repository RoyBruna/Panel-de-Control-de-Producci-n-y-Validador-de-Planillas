# SGP & RRHH — Sistema Integral de Operaciones, Administración de Personal y Pre-Liquidación

Sistema web corporativo para la gestión integral de Recursos Humanos, ingesta tolerante a planillas Excel desordenadas, control de turnos/asistencia, seguimiento médico/ART, pre-liquidación configurable de haberes y control operativo de producción industrial.

[![Demo en Vivo](https://img.shields.io/badge/Demo_en_Vivo-Render-brightgreen?style=for-the-badge&logo=render&logoColor=white)](https://panel-de-control-de-producci-n-y.onrender.com/)

> **URL en producción:** [https://panel-de-control-de-producci-n-y.onrender.com/](https://panel-de-control-de-producci-n-y.onrender.com/)

![Vista del Tablero Ejecutivo](screenshots/dashboard.png)

## Stack Tecnológico

- **Backend:** Node.js (22+), Express.js
- **Persistencia:** SQLite (`node:sqlite` nativo, WAL mode, integridad referencial, transacciones atómicas y precarga automática de datos de prueba)
- **Motor de Planillas:** SheetJS (`xlsx`) para lectura resiliente de `.xlsx`, `.xls` y `.csv` + ExcelJS (`exceljs`) para exportación de libros corporativos con formato, autofiltros y monedas
- **Frontend:** Vanilla HTML5, CSS3 corporativo sobrio, JavaScript ES6+ modular y Chart.js local (sin dependencias externas)

## Qué problema resuelve en RRHH y Planta

- **Resiste planillas Excel reales (mal armadas o complejas):** Detecta automáticamente encabezados desplazados bajo filas de título, expande celdas combinadas (`!merges`), aplica fill-down en bloques agrupados, consolida libros multi-hoja, entiende fechas mixtas (`18/12/2026`, `22-dic-26`, seriales Excel), comas decimales argentinas (`8,5`, `$ 7.350,00`), duraciones (`08:30`), turnos nocturnos calculados desde Entrada/Salida y abreviaturas de RRHH (`P`, `LM`, `ART`, `AI`, `FT`).
- **Mapeo personalizable y corrección inline:** Permite mapear visualmente cualquier estructura de columnas, guardar perfiles reutilizables por sector y corregir filas con errores directamente en pantalla antes de persistir.
- **Gestión completa de Administración de Personal:** Legajos con modalidad jornalizada o mensualizada, parte diario de asistencia y turnos, seguimiento de certificados médicos, siniestros ART, vencimientos y aptos de reintegro sincronizados automáticamente con el padrón.
- **Pre-Liquidación e Ítems configurables:** Calcula horas normales, extras al 50% y 100%, nocturnidad (Art. 200 LCT), feriados trabajados, antigüedad, presentismo (con justificación de pérdida), viáticos, bonos/adelantos y retenciones de ley. Permite crear/activar ítems de pago y ajustar parámetros de cálculo en vivo.
- **Exportación corporativa en 1 clic:** Genera libros Excel estilizados (`.xlsx`) de 5 hojas para Pre-Liquidación RRHH (`Resumen Ejecutivo`, `Pre-Liquidación`, `Detalle Asistencia`, `Licencias y Médico`, `Auditoría y Alertas`), Padrón de Personal y Reporte de Producción (`Resumen` + `Detalle`).

## Planillas de Prueba Incluidas

Disponibles en `data/` y descargables/cargables en 1 clic desde el **Importador Excel**:

- `data/parte_rrhh_desordenado.xlsx`: Libro multi-hoja con banners, encabezados en fila 4 y fila 3, celdas agrupadas, comas decimales, turno nocturno sin columna de horas, certificado médico inferido desde observaciones, fila de totales al pie y 2 errores deliberados para probar la corrección inline.
- `data/padron_personal_ejemplo.xlsx`: Altas y actualizaciones de personal con tarifas en formato moneda argentina (`$ 7.350,00`, `$ 1.540.000,00`).
- `data/muestra.xlsx` y `data/muestra_con_errores.xlsx`: Lotes de producción industrial y control de scrap.

## Seguridad y Control de Accesos

- **Autenticación robusta:** Contraseñas hasheadas con `scrypt` (salt aleatorio de 16 bytes + comparación en tiempo constante `timingSafeEqual` vía `node:crypto`).
- **Sesiones seguras:** Tokens opacos almacenados como hash `SHA-256` en SQLite y entregados en cookies `HttpOnly`, `SameSite=Strict` y `Secure` bajo HTTPS (con expiración a las 8 h y revocación inmediata en logout/desactivación).
- **Anti-CSRF y Anti-Fuerza Bruta:** Verificación de cabecera `X-CSRF-Token` en toda petición de escritura, rate limiting por IP en login/uploads/API y bloqueo automático de cuenta por 15 minutos tras 5 intentos fallidos.
- **Control de acceso por roles (RBAC):**
  - `ADMIN`: Acceso total, gestión de usuarios, desbloqueo de cuentas y registro de auditoría.
  - `RRHH`: Padrón, asistencia, control médico/ART, pre-liquidación, ítems, reglas y exportaciones.
  - `SUPERVISOR`: Operaciones de planta, partes diarios de asistencia y lectura sin datos salariales (ocultos desde backend).
- **Defensa en profundidad:** Cabeceras OWASP (`Content-Security-Policy` estricta, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `HSTS`), validación de firma binaria (*magic bytes*) en subidas `.xlsx`/`.xls`/`.csv` y mitigación de *Excel Formula Injection* al exportar.
- **Configuración en producción (Render):** Podés definir `ADMIN_PASSWORD`, `RRHH_PASSWORD` y `SUPERVISOR_PASSWORD` como variables de entorno.

## Instalación y Puesta en Marcha

```bash
cd panel-control-produccion
npm install
npm start
```

Abrir en el navegador: `http://localhost:3000`

## Arquitectura

```text
panel-control-produccion/
├── data/
│   ├── parte_rrhh_desordenado.xlsx   # Excel multi-hoja desordenado de prueba
│   ├── padron_personal_ejemplo.xlsx  # Padrón con formato moneda argentina
│   ├── muestra.xlsx                  # Planilla de producción limpia
│   └── muestra_con_errores.xlsx      # Planilla de producción con rechazos
├── public/
│   ├── index.html                    # Interfaz corporativa de 6 módulos
│   ├── styles.css                    # Sistema visual sobrio Slate/Navy
│   ├── app.js                        # Controlador RRHH, liquidación y producción
│   ├── importer.js                   # Asistente interactivo de mapeo y corrección
│   └── vendor/chart.umd.min.js       # Chart.js local
├── src/
│   ├── server.js                     # Servidor Express y bootstrap
│   ├── db.js                         # Esquema SQLite relacional (11 tablas)
│   ├── seed.js                       # Precarga automática de datos realistas
│   ├── generateSamples.js            # Generador de planillas complejas de prueba
│   ├── routes/
│   │   ├── rrhh.js                   # CRUD personal, asistencia, médico, ítems y nómina
│   │   ├── import.js                 # Análisis, perfiles, corrección y commit atómico
│   │   ├── upload.js                 # Carga rápida de producción
│   │   └── reportes.js               # Métricas y exportación de producción
│   └── services/
│       ├── smartExcelEngine.js       # Motor tolerante a Excels desordenados
│       ├── payrollEngine.js          # Motor de pre-liquidación y alertas RRHH
│       └── excelExport.js            # Exportador corporativo multi-hoja (ExcelJS)
├── screenshots/
│   └── dashboard.png
├── package.json
└── README.md
```
