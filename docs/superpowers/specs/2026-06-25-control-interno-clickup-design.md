# Diseño: Sistema de Control Interno en ClickUp
**Fecha:** 2026-06-25  
**Empresa inicial:** APOLO IMPORT SA  
**Año inicial:** 2026

---

## 1. Estructura en ClickUp

```
CONTROL INTERNO (Space — existente)
│
├── APOLO IMPORT SA (Folder)
│   ├── CONTROLES 2026 (List)
│   │   ├── Tarea 2: Conciliación Cuentas Banco sistema vs. Cuentas Banco externo
│   │   ├── Tarea 29: Pagos de IPS
│   │   ├── Tarea 51: Verificación de Arqueos de Tesorería
│   │   ├── Tarea 61: Verificación de cierres de cajeros
│   │   ├── Tarea 71: Inventario de facturas, notas de créditos y recibos
│   │   ├── Tarea 73: Verificación de Jaulas de Vuelta de Reparto
│   │   └── Tarea 74: Auditoría de Carga
│   └── CONTROLES 2027 (List — creada por script el 01/01/2027)
│
├── EMPRESA B (Folder)          ← mismo nivel que APOLO
│   └── CONTROLES 2026 (List)
│
└── EMPRESA C (Folder)          ← idem
    └── CONTROLES 2026 (List)
```

**Statuses personalizados por lista:** `PENDIENTE → EN PROCESO → COMPLETADA`

**Renovación anual:** El script se ejecuta al inicio de cada año con `--año YYYY` para crear una nueva lista con las mismas tareas. Las listas anteriores quedan archivadas en ClickUp.

---

## 2. Campos personalizados

### Campos informativos (precargados por el script, no modificables por el responsable)

| Campo | Tipo en ClickUp | Fuente en Excel |
|-------|----------------|-----------------|
| TIPO DE TAREA | Texto | Columna `TIPO DE TAREA` |
| ÁREA DE CONTROL | Texto | Columna `ÁREA DE CONTROL` |
| COD. TAREA | Número | Columna `COD. TAREA` |
| FRECUENCIA | Texto | Columna `FRECUENCIA` |

### Campos de ejecución (completados por el responsable)

| Campo | Tipo en ClickUp | Notas |
|-------|----------------|-------|
| CRITERIOS | Checklist por tarea | Criterios específicos de cada tarea, multi-selección |
| EVIDENCIA | Número | Dato numérico indicado en columna `EVIDENCIA` del Excel |
| COMENTARIOS | Texto largo | Observaciones libres |
| CARGA DE ARCHIVOS | Adjuntos nativos | Fotos, videos, documentos — función nativa de ClickUp |

### Campos nativos de ClickUp (sin configuración extra)
- **Assignees** — responsables asignados por correo
- **Fecha de inicio / vencimiento** — para recurrencia
- **Status** — PENDIENTE / EN PROCESO / COMPLETADA

---

## 3. Tareas del Excel (APOLO, 2026)

| COD | Nombre | Área | Tipo | Frecuencia | Responsable(s) |
|-----|--------|------|------|-----------|----------------|
| 2 | Conciliación Cuentas Banco sistema vs. Cuentas Banco externo | Finanzas | ANÁLISIS | Mensual | Clara Aveiro |
| 29 | Pagos de IPS | RR.HH. | ANÁLISIS | Mensual | Marcos Villalba |
| 51 | Verificación de Arqueos de Tesorería | Finanzas | ANÁLISIS | Diario | Gabriel Melgarejo |
| 61 | Verificación de cierres de cajeros | Finanzas | ANÁLISIS | Diario | Gabriel Melgarejo |
| 71 | Inventario de facturas, notas de créditos y recibos | Inventarios | CAMPO | Semestral | Gabriel Melgarejo, Cesar Gamarra |
| 73 | Verificación de Jaulas de Vuelta de Reparto | Operaciones | CAMPO | Diario | Gabriel Melgarejo |
| 74 | Auditoría de Carga | Operaciones | CAMPO | Mensual | Gabriel Melgarejo, Cesar Gamarra |

### Checklists de CRITERIOS por tarea

| COD | Criterios |
|-----|-----------|
| 2 | Sin anomalías / Diferencia de saldo entre Sistema y Banco / Incumplimiento de procedimientos |
| 29 | Sin anomalías / Diferencia entre Declaración vs sistema - Monto Gs. / Diferencia entre Declaración vs sistema - Colaboradores |
| 51 | Sin anomalías / Discrepancias entre reportes / Sobrante / Faltante / Incumplimiento de procedimientos |
| 61 | Sin anomalías / Falta justificación/vale / Sobrante / Faltante / Incumplimiento de procedimientos |
| 71 | Sin anomalías / Ausencia de comprobante respaldatorio / Incumplimiento de procedimientos |
| 73 | Sin anomalías / Sobrante / Faltante / Días de atraso en el traslado de la mercadería / Ausencia de claseo de productos (Pallets) / Incumplimiento de procedimientos |
| 74 | Sin anomalías / Sobrante / Faltante / Invertidos / Averiados / Incumplimiento de procedimientos |

---

## 4. Recurrencia de tareas

| Frecuencia | Configuración ClickUp | Tareas |
|-----------|----------------------|--------|
| Diario | `every 1 day` desde 01/01/2026 | COD 51, 61, 73 |
| Mensual | `every 1 month` desde 01/01/2026 | COD 2, 29, 74 |
| Semestral | `every 6 months` desde 01/01/2026 | COD 71 |

---

## 5. Permisos

- **Tareas privadas:** todas las tareas se crean con `private: true`
- **Admin (usuario actual):** agregado como watcher en todas las tareas — ve todo
- **Responsables:** solo ven las tareas en las que están asignados

---

## 6. ClickUp Docs por tarea

Por cada tarea se crea un **Doc** dentro de la carpeta de la empresa con la siguiente estructura:

```
📄 Tarea {COD}: {CONTROLES ESPECÍFICOS}
─────────────────────────────────────────
📋 Metodología
   [Contenido de columna METODOLOGÍA ACTUALIZADA 2026, sección de la empresa]

📌 Premisas (definición de criterios)
   [Contenido de columna PREMISAS, sección de la empresa]

🔢 Evidencia requerida
   [Contenido de columna EVIDENCIA, sección de la empresa]
```

**Extracción de sección por empresa:** Las columnas METODOLOGÍA, PREMISAS y EVIDENCIA contienen texto con secciones marcadas (`GRUPO APOLO:`, `LOS JARDINES:`, `BOX:`). El script extrae únicamente la sección correspondiente a la empresa actual.

---

## 7. Arquitectura del script

### Archivos

```
ci_clickup/
├── ci_clickup.xlsx          ← Excel con las tareas
├── create_tasks.py          ← script principal
├── .env                     ← CLICKUP_API_KEY (no subir a git)
└── requirements.txt         ← pandas, requests, python-dotenv
```

### Flujo de ejecución

```
1. Leer argumentos: --empresa, --año, --excel
2. Leer Excel → DataFrame
3. Autenticar con ClickUp API (token del .env)
4. Crear (o reusar) Folder de la empresa en CONTROL INTERNO
5. Crear List "CONTROLES {año}" en el folder
6. Crear custom fields en la lista (informativos + ejecución)
7. Resolver correos → IDs de usuarios ClickUp
8. Por cada tarea:
   a. Crear tarea "Tarea {COD}: {control}" con private=True
   b. Asignar responsable(s)
   c. Completar campos informativos (texto fijo)
   d. Configurar recurrencia desde 01/01/{año}
   e. Agregar al admin como watcher
   f. Crear checklist "CRITERIOS" con criterios específicos de la tarea
   g. Crear Doc con metodología, premisas y evidencia (sección empresa)
9. Imprimir resumen: tareas creadas, errores
```

### Uso por línea de comandos

```bash
# Primera vez — APOLO 2026
python create_tasks.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx

# Renovación anual — APOLO 2027
python create_tasks.py --empresa "APOLO IMPORT SA" --año 2027 --excel ci_clickup.xlsx

# Empresa nueva
python create_tasks.py --empresa "EMPRESA B" --año 2026 --excel empresa_b.xlsx
```

### Variables de entorno (.env)

```
CLICKUP_API_KEY=pk_xxxxxxxxxxxxx
CLICKUP_SPACE_ID=90176162847
CLICKUP_ADMIN_EMAIL=controlinternoauditorcampo9@apolo.com.py
```

---

## 8. Recomendaciones adicionales de ClickUp

### Dashboard de cumplimiento
Widgets recomendados:
- % tareas COMPLETADA por área
- Tareas vencidas por responsable
- Progreso mensual acumulado

### Automatizaciones sugeridas
| Disparador | Acción |
|-----------|--------|
| Tarea vence y sigue PENDIENTE | Notificación al responsable + al admin |
| Tarea pasa a EN PROCESO | Notificación al admin |
| Tarea completada | Nueva instancia recurrente creada automáticamente |

### Vistas recomendadas para el admin
- **Vista Tabla** — todos los campos como hoja de cálculo, exportable
- **Vista Calendario** — tareas diarias/mensuales en calendario
- **Vista Board** — kanban por estado

### Plantilla de lista
Una vez creada la lista de APOLO, guardarla como plantilla en ClickUp para aplicarla visualmente a empresas futuras sin el script.

---

## 9. Escalabilidad multi-empresa

El script soporta cualquier empresa con el mismo Excel (o uno adaptado):
- Una carpeta por empresa, al mismo nivel dentro de CONTROL INTERNO
- Una lista por año dentro de cada carpeta
- Los campos personalizados y checklists se crean fresh por lista
- La sección de metodología/premisas/evidencia se extrae por empresa automáticamente
