const express = require('express');
const mysql = require('mysql2/promise');
const os = require('os');
const app = express();
app.use(express.json());

// Registro por solicitud con Trace ID (observabilidad) y cabecera con la instancia que atendio
app.use((req, res, next) => {
    const traceId = req.headers['x-correlation-id'] || 'no-trace-id';
    res.set('X-Served-By', os.hostname());
    console.log(`[TraceID: ${traceId}] ${req.method} ${req.originalUrl}`);
    next();
});

// Configuración de la Base de Datos (puedes usar variables de entorno)
const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || 'tu_contraseña',
    database: process.env.DB_DATABASE || 'tienda_db'
});

// Endpoint para consultar producto
app.get('/products/:id', async (req, res) => {
    try {
        const [rows] = await pool.query('SELECT * FROM products WHERE id = ?', [req.params.id]);
        if (rows.length === 0) return res.status(404).json({ error: 'Producto no encontrado' });
        res.json(rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Endpoint crítico: Descontar stock de forma atómica y segura ante concurrencia
app.post('/inventory/reduce', async (req, res) => {
    const { productId, quantity } = req.body;
    let connection;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();

        // Consulta atómica: solo actualiza si hay stock suficiente en el momento exacto
        const [result] = await connection.query(
            'UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?',
            [quantity, productId, quantity]
        );

        if (result.affectedRows === 0) {
            await connection.rollback();
            connection.release();
            return res.status(400).json({ success: false, message: 'Stock insuficiente o producto agotado' });
        }

        await connection.commit();
        connection.release();
        res.json({ success: true, message: 'Stock actualizado correctamente' });
    } catch (err) {
        // getConnection ahora esta dentro del try: si la BD cae se responde 500 controlado y el proceso no se cae
        if (connection) {
            try { await connection.rollback(); } catch (e) {}
            connection.release();
        }
        res.status(500).json({ error: err.message });
    }
});

app.listen(3001, () => console.log('Inventory Service corriendo en puerto 3001'));
