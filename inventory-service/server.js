const express = require('express');
const mysql = require('mysql2/promise');
const app = express();
app.use(express.json());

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
    const connection = await pool.getConnection();
    try {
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
        await connection.rollback();
        connection.release();
        res.status(500).json({ error: err.message });
    }
});

app.listen(3001, () => console.log('Inventory Service corriendo en puerto 3001'));