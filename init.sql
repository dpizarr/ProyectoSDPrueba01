CREATE DATABASE IF NOT EXISTS tienda_db;
USE tienda_db;

CREATE TABLE IF NOT EXISTS products (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    price DECIMAL(10,2) NOT NULL,
    stock INT NOT NULL
);

INSERT INTO products (id, name, price, stock) 
VALUES (1, 'Producto de Prueba', 10.00, 100)
ON DUPLICATE KEY UPDATE stock = 100;

CREATE TABLE IF NOT EXISTS orders (
    id INT AUTO_INCREMENT PRIMARY KEY,
    product_id INT NOT NULL,
    quantity INT NOT NULL,
    total DECIMAL(10,2) NOT NULL,
    totalPrice DECIMAL(10,2) NULL,
    createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
