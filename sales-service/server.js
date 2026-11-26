const express = require('express');
const mysql = require('mysql2/promise');
const axios = require('axios');
const app = express();
app.use(express.json());
app.use(express.static('public'));

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || 'tu_contraseña',
    database: process.env.DB_DATABASE || 'tienda_db'
});

// URL del microservicio de inventario (por red)
const INVENTORY_SERVICE_URL = process.env.INVENTORY_URL || 'http://localhost:3001';

app.post('/orders', async (req, res) => {
    const { productId, quantity } = req.body;
    
    // Captura opcional de Trace ID para la observabilidad (E6)
    const traceId = req.headers['x-correlation-id'] || 'no-trace-id';
    console.log(`[TraceID: ${traceId}] Procesando orden para producto ${productId}`);

    try {
        // 1. Comunicación por red con el microservicio secundario (Inventario)
        const inventoryResponse = await axios.post(`${INVENTORY_SERVICE_URL}/inventory/reduce`, {
            productId,
            quantity
        }, {
            headers: { 'x-correlation-id': traceId }
        });

        if (!inventoryResponse.data.success) {
            return res.status(400).json({ error: 'No se pudo procesar la venta por falta de stock' });
        }

        // 2. Obtener el precio real del producto desde la base de datos
        const [prodRows] = await pool.query('SELECT price FROM products WHERE id = ?', [productId]);
        if (prodRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Producto no encontrado para la venta', traceId });
        }
        const unitPrice = prodRows[0].price;
        const total = quantity * unitPrice;

        // 3. Registrar la venta en su propia persistencia con el total exacto
        const [result] = await pool.query(
            'INSERT INTO orders (product_id, quantity, total) VALUES (?, ?, ?)',
            [productId, quantity, total]
        );

        res.status(201).json({ 
            success: true, 
            orderId: result.insertId, 
            message: 'Venta registrada con éxito',
            traceId 
        });

    } catch (err) {
        // Si el microservicio de inventario respondió con un error controlado (ej. 400 stock insuficiente)
        if (err.response) {
            return res.status(err.response.status).json({ 
                error: err.response.data.message || err.response.data.error || 'Stock insuficiente' 
            });
        }

        // Manejo de excepciones / Fallback para la prueba de dependencia no disponible o caída de instancia (E2 / E3)
        if (err.code === 'ENOTFOUND' || err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT') {
            return res.status(503).json({ 
                error: 'Servicio de inventario no disponible temporalmente (Tolerancia a fallos activada). Intente más tarde.' 
            });
        }
        
        res.status(500).json({ error: err.message });
    }
});


// Endpoint para registrar nuevos productos (CRUD)
app.post('/products', async (req, res) => {
    const { name, price, stock } = req.body;
    const traceId = req.headers['x-correlation-id'] || 'no-trace-id';
    try {
        const [result] = await pool.query(
            'INSERT INTO products (name, price, stock) VALUES (?, ?, ?)',
            [name, price, stock]
        );
        res.status(201).json({
            success: true,
            productId: result.insertId,
            message: 'Producto creado exitosamente',
            traceId
        });
    } catch (err) {
        res.status(500).json({ error: err.message, traceId });
    }
});


// Endpoint para listar productos (Inventario)
app.get('/products', async (req, res) => {
    try {
        const [rows] = await pool.query('SELECT * FROM products ORDER BY id DESC');
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Endpoint para listar órdenes (Ventas)
app.get('/orders', async (req, res) => {
    try {
        const [rows] = await pool.query('SELECT * FROM orders ORDER BY id DESC');
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Endpoint para actualizar un producto (UPDATE)
app.put('/products/:id', async (req, res) => {
    const { id } = req.params;
    const { name, price, stock } = req.body;
    const traceId = req.headers['x-correlation-id'] || 'no-trace-id';
    try {
        const [result] = await pool.query(
            'UPDATE products SET name = ?, price = ?, stock = ? WHERE id = ?',
            [name, price, stock, id]
        );
        if (result.affectedRows === 0) {
            return res.status(404).json({ success: false, message: 'Producto no encontrado', traceId });
        }
        res.json({ success: true, message: 'Producto actualizado correctamente', traceId });
    } catch (err) {
        res.status(500).json({ error: err.message, traceId });
    }
});

// Endpoint para eliminar un producto (DELETE)
app.delete('/products/:id', async (req, res) => {
    const { id } = req.params;
    const traceId = req.headers['x-correlation-id'] || 'no-trace-id';
    try {
        const [result] = await pool.query('DELETE FROM products WHERE id = ?', [id]);
        if (result.affectedRows === 0) {
            return res.status(404).json({ success: false, message: 'Producto no encontrado', traceId });
        }
        res.json({ success: true, message: 'Producto eliminado correctamente', traceId });
    } catch (err) {
        res.status(500).json({ error: err.message, traceId });
    }
});
app.listen(3002, () => console.log('Sales Service corriendo en puerto 3002'));