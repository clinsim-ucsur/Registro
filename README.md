# ClinSim UCSUR — Sistema de Control de Asistencias y Gestión Operativa

Sistema integral de registro y control de asistencia en tiempo real, validación por geolocalización y estaciones fijas, programación mensual de técnicos y analítica operativa para los Centros de Simulación Clínica de la Universidad Científica del Sur (**UCSUR**).

---

## Características Principales

### 1. Marcación de Asistencias Inteligente (Entrada y Salida)
- **Roles Operativos:** Técnicos de Simulación, Docentes y Pacientes Simulados.
- **Validación Instantánea por DNI:** Detección automática de rol, sede asignada, estado del día (`ENTRADA` / `SALIDA`), turno o módulos diarios sin pasos manuales innecesarios.
- **Modo Híbrido (Celular GPS + Estación Fija Kiosco):**
  - En dispositivos móviles personales valida geocercas perimétricas por campus (`Campus Villa`, `Campus Norte`, `Campus Ate`, `Campus Aramburú`).
  - En PCs de recepción permite autorización como Estación Fija mediante códigos de un solo uso (OTP) por sede.
- **Token Único Local por DNI (v3):** En teléfonos personales, el DNI activa un token criptográfico exclusivo guardado en el dispositivo para impedir suplantaciones y evitar cruces entre celulares con especificaciones idénticas (iOS/Android), con opción de liberación desde el panel administrativo.
- **Sincronización en Vivo con Programación Diaria (Google Sheets / Excel):**
  - Lectura automática de ambientes, cursos y módulos horarios para Docentes y Pacientes Simulados, con alertas y notificaciones Web Push de cambio/fin de módulo.
  - Validación dinámica del ingreso de técnicos en Campus Ate según la primera actividad programada del día en la hoja diaria.
- **Cambio Interno de Turno en Día de Descanso:** Alerta informativa cuando un técnico intenta marcar en su día de descanso, con confirmación opcional para registrar la asistencia de todas formas.
- **Soporte Offline (PWA):** Almacenamiento local ante cortes de conectividad y sincronización automática al recuperar la conexión.

### 2. Cronograma Mensual de Técnicos (Importación Excel y PDF)
- **Importación Unificada (Excel y PDF):** Botón **Importar** con soporte para archivos `.xlsx`, `.xls`, `.csv` y `.pdf` del formato institucional de rol mensual, con detección automática de mes/año, expansión de celdas combinadas (como `VACACIONES`) y lectura de rotaciones entre sedes y horarios especiales.
- **Editor Visual tipo Calendario por Sedes:** Vista previa interactiva con barra horizontal de asignación rápida de estados (`M`, `T`, `I`, `EV`, `D`, `F`, `VAC`) y rotaciones entre campus sin tapar el calendario.
- **Gestor de Guardias Dominicales y Horas Extras:** Programación rápida multisede para domingos y cálculo automático de sobretiempo configurable.

### 3. Reglas de Tolerancia y Horarios Configurables
- Todos los horarios de entrada, minutos de gracia, umbrales de tardanza/falta y días aplicables se configuran dinámicamente desde el módulo **Turnos y Reglas de Tolerancia** del panel administrativo.
- **Modo Horario de Verano:** Activación y desactivación global para técnicos desde el panel de reglas sin sobrescribir sus turnos regulares.
- **Excepciones por Técnico:** Liberación manual para ingreso fuera de hora o asignación de reglas personalizadas a técnicos específicos.

### 4. Gestión de Personal y Niveles Administrativos
- **Directorio Operativo y Carga Masiva:** Registro individual y carga masiva en Excel/CSV con plantillas descargables (`public/templates/`).
- **Preservación de Historial al Dar de Baja:** Al retirar a un técnico o colaborador del listado activo (`isActive = false`), se conserva intacto todo su historial de marcaciones para reportes y auditoría, y puede reactivarse si vuelve a incorporarse.
- **Doble Perfil (Operativo + Admin) y 4 Niveles de Acceso:** `Super Admin`, `Admin General`, `Admin por Sede` y `Coordinador de Pacientes Simulados`, con control granular de módulos y cambio obligatorio de contraseña en el primer inicio de sesión.

### 5. Reportes, Regularización, Analítica y Auditoría
- **Métricas en Tiempo Real:** Gráficos de puntualidad, tardanzas, ausentismo y cobertura por sede, además de visor en vivo de la programación diaria.
- **Regularización Manual:** Registro de salidas olvidadas y edición/regularización manual de entradas (restringida a `Super Admin` y `Admin General`).
- **Exportación Oficial:** Descarga de consolidados en **Excel (`.xlsx`)**, **CSV** y **PDF**.
- **Informe de Logs:** Bitácora de auditoría de accesos y acciones administrativas exclusiva de `Super Admin`.

---

## Stack Tecnológico

- **Framework:** [Next.js 16 (App Router)](https://nextjs.org/) con React 19 y TypeScript.
- **Estilos y UI:** Tailwind CSS v4, Radix UI, Lucide Icons y Recharts.
- **Base de Datos y ORM:** PostgreSQL (Neon Serverless) con [Prisma ORM](https://www.prisma.io/).
- **Importación y Reportes:** SheetJS (`xlsx`), `pdfjs-dist` (lectura de PDFs en servidor), `jsPDF` y `jsPDF-AutoTable`.
- **Notificaciones Push:** Web Push (`web-push`) y Service Worker (`public/sw.js`).

---

## Puesta en Marcha Local

### Prerrequisitos
- Node.js 20+
- Gestor de paquetes `npm`

### Pasos
1. Clonar el repositorio:
   ```bash
   git clone https://github.com/clinsim-ucsur/Registro.git
   cd Registro
   ```

2. Instalar dependencias:
   ```bash
   npm install
   ```

3. Configurar las variables de entorno en `.env`:
   ```env
   DATABASE_URL="postgresql://usuario:contraseña@servidor/bd?sslmode=require"
   ```

4. Generar el cliente de Prisma:
   ```bash
   npx prisma generate
   ```

5. Iniciar el servidor de desarrollo:
   ```bash
   npm run dev
   ```

6. Abrir [http://localhost:3000](http://localhost:3000) en el navegador.

### Verificación y Pruebas
```bash
npx tsc --noEmit
npm test
```

---

## Manuales y Documentación

Los manuales oficiales en formato PDF están disponibles directamente en el módulo **Manuales** del panel administrativo y ubicados en:
- `public/manuales/` (Manuales por rol: Usuario Final, Super Admin, Admin General, Admin por Sede y Coordinador de Pacientes Simulados).
- `public/manuals/Guia_Instalacion_App_Celular_UCSUR.pdf` (Guía visual de instalación en Android y iPhone).
- `ARQUITECTURA_Y_ARCHIVOS.md` (Mapa completo de carpetas y módulos del proyecto).
