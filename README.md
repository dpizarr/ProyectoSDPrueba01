# Sistema Distribuido de Inventario y Ventas (UTP)
Arquitectura de microservicios basada en Node.js, Express, Docker y MySQL desplegada en AWS EC2.

## Estructura del Proyecto
- `inventory-service/`: Microservicio de gestión de inventario y catálogo.
- `sales-service/`: Microsevicio de ventas y orquestación de pedidos.
- `docker-compose.yml`: Archivo de orquestación para el despliegue multicontenedor.
- `init.sql`: Script de inicialización y esquema relacional de la base de datos MySQL.

## Instrucciones de Instalación y Ejecución
1. Clonar el repositorio en la instancia de AWS EC2:
   ```bash
   git clone [https://github.com/dpizarr/ProyectoSDPrueba01.git](https://github.com/dpizarr/ProyectoSDPrueba01.git)
   cd ProyectoSDPrueba01
