# Magnitud de las anomalías — diseño

**Fecha:** 2026-12-04 · **Commits:** `e025046` (unidades), `a9697f3` (cálculo), `d778258` (Calidad),
`0cb2ebc` (vista), `7c63e24` (chat)

## Pedido

La pestaña Anomalías solo contaba anomalías (cantidad y % de ejecuciones). El usuario quería ver
también **cuánto**: Gs faltantes o sobrantes donde hay dinero, cuántos incumplimientos de
procedimiento tuvo una tarea, etc., revisando todos los tipos de evidencia de cada tarea.

## Lo que mostraron los datos (snapshot de producción, 13.564 instancias, 2026-12-04)

- **864** criterios tildados con evidencia > 0.
- **La unidad depende de la tarea**, y en la 128 también del grupo de empresa (Gs en BOX, ítems en
  GRUPO APOLO: mínimo 2, mediana 1,5 M en la misma columna). Sumar "Faltante" entre tareas mezclaba
  guaraníes con cajas.
- **El texto de la columna `EVIDENCIA` no se puede parsear con confianza:** el de la 62 es copia del
  de la 61, el de la 111 copia del de la 109, el de la 159 copia del de la 151, y 16, 47, 52 (BOX),
  155 (BOX) y 164 no tienen texto. Por eso el mapa es manual (`unidades_evidencia.py`).
- **Tres valores imposibles** arruinaban cualquier total: Tarea 128 Sobrante 462.149.103.147,
  Tarea 10 120.264.000.000, Tarea 61 Incumplimiento 6.022.889 (parecen Gs en un campo de casos).
- Variantes de un mismo criterio: "procedimiento"/"procedimientos", "Discrepanacias", "mercaderia"/"mercadería".
- 0 valores negativos.

## Unidades asumidas (confirmadas por el usuario el 2026-12-04)

| Tarea | Asumido | Por qué |
|---|---|---|
| 16 | Gs | Sin texto; igual que los demás inventarios (89, 116, 149, 150) |
| 47 | Gs | Sin texto; diferencia de saldo contra el reporte de la tarjeta |
| 111 | casos | Texto copiado de la 109 |
| 159 | Gs | Texto copiado de la 151; valores de 160.000 a 500.000.000 |
| 121 BOX | kg | Lo que dice el Excel, aunque parece copiado de la 100 |
| 63 | unidades | El Excel pide "unidades de productos": no suma a incumplimientos |
| 164 | casos | Sin texto; cantidad de básculas |

## Decisiones

1. **Faltante y sobrante nunca se compensan:** las dos son fallas de control.
2. **"Otros Gs" solo en su propio desglose** (decisión del usuario): 1.052 M en el año, 95% saldos
   de conciliación de la 159, que no son pérdidas.
3. **"Otros" solo desglosado por criterio** (decisión del usuario): mezcla unidades.
4. **Atípico = tope por unidad o 1000× la mediana anual de su grupo** (con 5+ valores). Con 100× se
   marcaban valores reales (stock negativo 15.229 en un depósito matriz, mediana 22; 3.980 unidades
   en la 76 de VE, mediana 12). Con 1000× + topes quedan exactamente los 3 errores.
5. Los atípicos se excluyen de los totales, se listan en la vista y son un problema de Calidad
   (`evidencia_atipica`), que el barrido diario de Python refetchea sin la ventana de 45 días.
6. Incumplimientos por sucursal y por tarea = suma de casos (cambiado el mismo día a pedido del usuario;
   antes había un toggle Total / Por ejecución con default por ejecución). El promedio por ejecución,
   con denominador = ejecuciones de tareas que miden incumplimiento, queda en el tooltip.

## Resultado con el año 2026 (al 2026-12-04)

| | Total | Registros |
|---|---|---|
| Gs faltante | 178.125.430 | 94 |
| Gs sobrante | 34.427.742 | 149 |
| Incumplimientos | 668 casos | 215 |
| Mercadería con diferencia | 1.064 unidades | 45 |
| Vencidos detectados | 822 unidades | 86 |

El 95% de los Gs sale de conteos e inventarios (130, 128, 116), no de arqueos de caja.

## Fuera de alcance

Las evaluaciones 66 y 97 (Óptimo/Preventivo/Crítico, Excelente…Alerta): la evidencia es un puntaje
(`porcentaje`), no una anomalía. Quedan declaradas en el mapa para que el test de cobertura pase,
pero ninguna vista las suma.
