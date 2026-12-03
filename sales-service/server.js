const express = require('express');
const mysql = require('mysql2/promise');
const axios = require('axios');
const app = express();
app.use(express.json());

// Trace ID: usa el que envia el cliente (x-correlation-id) o genera uno; se devuelve siempre en la cabecera X-Trace-Id
app.use((req, res, next) => {
    req.traceId = req.headers['x-correlation-id'] ||
        ('trc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7));
    res.set('X-Trace-Id', req.traceId);
    next();
});

app.use(express.static('public'));

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || 'tu_contraseña',
    database: process.env.DB_DATABASE || 'tienda_db'
});

// ---- Microservicio de inventario: balanceo round-robin + failover + timeout ----
// INVENTORY_URLS = lista separada por comas (ej. http://inventory_service:3001,http://inventory_service_replica:3001)
const INVENTORY_URLS = (process.env.INVENTORY_URLS || process.env.INVENTORY_URL || 'http://localhost:3001')
    .split(',').map(s => s.trim()).filter(Boolean);
const INVENTORY_TIMEOUT_MS = parseInt(process.env.INVENTORY_TIMEOUT_MS || '2000', 10);
// Solo se reintenta en la siguiente instancia si la solicitud NO pudo llegar (evita descontar stock dos veces)
const RETRYABLE = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH']);
const NETWORK_ERRORS = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ETIMEDOUT', 'ECONNABORTED']);
let rr = 0;

async function callInventory(method, path, body, traceId) {
    const start = rr++ % INVENTORY_URLS.length;
    let lastErr;
    for (let i = 0; i < INVENTORY_URLS.length; i++) {
        const base = INVENTORY_URLS[(start + i) % INVENTORY_URLS.length];
        try {
            const response = await axios({
                method, url: base + path, data: body,
                timeout: INVENTORY_TIMEOUT_MS,
                headers: { 'x-correlation-id': traceId }
            });
            console.log(`[TraceID: ${traceId}] Inventario atendido por ${base}`);
            return { data: response.data, instance: base };
        } catch (err) {
            lastErr = err;
            if (err.response || !RETRYABLE.has(err.code)) throw err;
            console.log(`[TraceID: ${traceId}] Instancia ${base} no disponible (${err.code}); failover a la siguiente`);
        }
    }
    throw lastErr;
}

function inventoryError(err, res, traceId) {
    if (err.response) {
        // Error controlado del inventario (ej. 400 stock insuficiente)
        const d = err.response.data || {};
        return res.status(err.response.status).json({
            error: d.message || d.error || 'Stock insuficiente', traceId
        });
    }
    // Manejo de excepciones / Fallback para dependencia no disponible o caida de instancias (E2 / E3)
    if (NETWORK_ERRORS.has(err.code)) {
        return res.status(503).json({
            error: 'Servicio de inventario no disponible temporalmente (Tolerancia a fallos activada). Intente más tarde.',
            traceId
        });
    }
    return res.status(500).json({ error: err.message, traceId });
}

app.post('/orders', async (req, res) => {
    const { productId, quantity } = req.body;
    const traceId = req.traceId;
    console.log(`[TraceID: ${traceId}] Procesando orden para producto ${productId}`);

    try {
        // 1. Comunicación por red con el microservicio secundario (Inventario)
        const inventoryResponse = await callInventory('post', '/inventory/reduce', { productId, quantity }, traceId);

        if (!inventoryResponse.data.success) {
            return res.status(400).json({ error: 'No se pudo procesar la venta por falta de stock', traceId });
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
        return inventoryError(err, res, traceId);
    }
});

// Consulta de un producto a traves del microservicio de inventario (ruta distribuida: ventas -> inventario -> BD)
app.get('/products/:id', async (req, res) => {
    const traceId = req.traceId;
    console.log(`[TraceID: ${traceId}] Consultando producto ${req.params.id} en inventario`);
    try {
        const r = await callInventory('get', `/products/${req.params.id}`, null, traceId);
        res.json(r.data);
    } catch (err) {
        return inventoryError(err, res, traceId);
    }
});

// Endpoint para registrar nuevos productos (CRUD)
app.post('/products', async (req, res) => {
    const { name, price, stock } = req.body;
    const traceId = req.traceId;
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
    const traceId = req.traceId;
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
    const traceId = req.traceId;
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

app.listen(3002, () => console.log(`Sales Service corriendo en puerto 3002 (inventario: ${INVENTORY_URLS.join(', ')})`));
