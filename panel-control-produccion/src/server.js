const path = require('path');
const fs = require('fs');
const express = require('express');

const { seedIfEmpty } = require('./seed');
const { generateAllSamples } = require('./generateSamples');
const uploadRoutes = require('./routes/upload');
const reportesRoutes = require('./routes/reportes');
const rrhhRoutes = require('./routes/rrhh');
const importRoutes = require('./routes/import');

seedIfEmpty();
if (!fs.existsSync(path.join(__dirname, '..', 'data', 'parte_rrhh_desordenado.xlsx'))) {
  generateAllSamples().catch(err => console.error('[Samples]', err.message));
}

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use('/api/upload', uploadRoutes);
app.use('/api/reportes', reportesRoutes);
app.use('/api/rrhh', rrhhRoutes);
app.use('/api/import', importRoutes);

app.get('/health', (req, res) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

app.use((err, req, res, next) => {
  console.error('[Error no controlado]', err);
  res.status(500).json({ error: err.message || 'Error interno del servidor.' });
});

app.listen(PORT, () => {
  console.log(`[Servidor] SGP & RRHH corriendo en http://localhost:${PORT}`);
});
