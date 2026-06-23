require('dotenv').config();
const express = require('express');
const mqtt = require('mqtt');
const { Pool } = require('pg');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

// --- 1. CONFIGURACIÓN DE LA BASE DE DATOS (PostgreSQL) ---
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    // Railway requiere SSL para la conexión externa, por eso lo activamos
    ssl: { rejectUnauthorized: false } 
});

// Función para inicializar la tabla automáticamente si no existe
const initDB = async () => {
    const query = `
        CREATE TABLE IF NOT EXISTS historial (
            id SERIAL PRIMARY KEY,
            evento VARCHAR(255) NOT NULL,
            fecha TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    `;
    try {
        await pool.query(query);
        console.log('✅ Base de datos: Tabla "historial" lista.');
    } catch (err) {
        // Ignoramos el error inicial si no hay BD local configurada aún
        console.log('⚠️ Aviso BD: No se pudo conectar/crear la tabla todavía. (Normal si no hay BD local)');
    }
};
initDB();

// --- 2. CONFIGURACIÓN DE MQTT (El "Puente" con el ESP32) ---
const mqttClient = mqtt.connect(process.env.MQTT_URL, {
    username: process.env.MQTT_USER,
    password: process.env.MQTT_PASS
});

mqttClient.on('connect', () => {
    console.log('✅ MQTT: Backend conectado a HiveMQ exitosamente.');
    
    // Nos suscribimos al tópico donde el ESP32 avisa lo que pasa
    mqttClient.subscribe('vitalink/dispensador/eventos', (err) => {
        if (!err) {
            console.log('👂 MQTT: Escuchando eventos del dispensador...');
        }
    });
});

mqttClient.on('message', async (topic, message) => {
    const payload = message.toString();
    console.log(`📥 [${topic}] Evento recibido: ${payload}`);
    
    // Guardar el evento en la base de datos
    try {
        const query = 'INSERT INTO historial (evento) VALUES ($1)';
        await pool.query(query, [payload]);
        console.log('💾 Evento guardado en la base de datos.');
    } catch (err) {
        console.error('❌ Error al intentar guardar en BD:', err.message);
    }
});

mqttClient.on('error', (error) => {
    console.error('❌ Error de MQTT:', error);
});

// --- 3. API REST (Para que la App Móvil consuma los datos) ---
app.get('/api/accesos', async (req, res) => {
    try {
        // Traemos los últimos 50 eventos ordenados del más nuevo al más viejo
        const result = await pool.query('SELECT * FROM historial ORDER BY fecha DESC LIMIT 50');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: 'Error al consultar el historial en la base de datos' });
    }
});

// --- INICIO DEL SERVIDOR ---
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🚀 Servidor Express corriendo en el puerto ${PORT}`);
});