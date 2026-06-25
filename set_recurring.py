"""
Configura la recurrencia en todas las tareas de Control Interno.
Usa el endpoint privado de ClickUp descubierto por intercepción.
Ejecuta los requests desde dentro del navegador autenticado (fetch en página).

Uso: python set_recurring.py
"""

import asyncio
import json
from playwright.async_api import async_playwright

BASE_URL = "https://frontdoor-prod-us-west-2-3.clickup.com/scheduling/v2/task/{task_id}/recur"

# Campos comunes del payload (capturados del workspace real)
COMMON = {
    "periodically":               False,
    "simple_settings":            True,
    "ignore_weekends":            False,
    "hours":                      20,
    "minutes":                    59,
    "create_new_task":            False,
    "recur_data":                 None,
    "status_type":                1,
    "recur_new_status":           "pendiente",
    "recur_new_status_id":        "p90176162847_uQQYhAkm",
    "recur_on_schedule":          False,
    "reschedule_on_due_date_change": True,
    "timezone":                   "America/Asuncion",
}

# (task_id, nombre, FREQ, INTERVAL, DTSTART, last_recur_output_ms, month_setting)
# DTSTART = fecha de vencimiento del primer período (ISO 8601 UTC)
# last_recur_output_ms = mismo valor en milisegundos Unix
TASKS = [
    ("86e21epzp", "Tarea 2: Conciliación Cuentas Banco",            "MONTHLY", 1, "20260131T000000Z", 1769817599000, "last"),
    ("86e21eq3n", "Tarea 29: Pagos de IPS",                         "MONTHLY", 1, "20260131T000000Z", 1769817599000, "last"),
    ("86e21eq88", "Tarea 51: Verificación de Arqueos de Tesoreria", "MONTHLY", 1, "20260131T000000Z", 1769817599000, "last"),
    ("86e21eqcd", "Tarea 61: Verificación de cierres de cajeros",   "DAILY",   1, "20260101T000000Z", 1767311999000, None),
    ("86e21eqfb", "Tarea 73: Verificación de Jaulas de Reparto",    "DAILY",   1, "20260101T000000Z", 1767311999000, None),
    ("86e21eqj1", "Tarea 74: Auditoria de Carga",                   "MONTHLY", 1, "20260131T000000Z", 1769817599000, "last"),
    ("86e21eqnc", "Tarea 71: Inventario de facturas",               "MONTHLY", 1, "20260131T000000Z", 1769817599000, "last"),
]

def build_payload(freq: str, interval: int, dtstart: str,
                  last_recur_ms: int, month_setting) -> dict:
    rrule = f"DTSTART:{dtstart}\nRRULE:FREQ={freq};INTERVAL={interval}"
    if freq == "MONTHLY":
        rrule += ";BYMONTHDAY=-1"  # último día del mes

    payload = dict(COMMON)
    payload["rrule"]             = rrule
    payload["last_recur_output"] = last_recur_ms
    payload["month_setting"]     = month_setting
    return payload

async def put_via_page(page, url: str, payload: dict) -> tuple[int, str]:
    """Ejecuta PUT desde dentro de la página autenticada de ClickUp."""
    result = await page.evaluate("""
        async ([url, payload]) => {
            try {
                const resp = await fetch(url, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify(payload)
                });
                const text = await resp.text();
                return { status: resp.status, text: text };
            } catch (e) {
                return { status: 0, text: String(e) };
            }
        }
    """, [url, payload])
    return result["status"], result["text"]

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=False, slow_mo=50)
        context = await browser.new_context()
        page    = await context.new_page()

        print("Abriendo ClickUp...")
        await page.goto("https://app.clickup.com", wait_until="domcontentloaded")

        print("\nLogueate en ClickUp si es necesario.")
        print("Cuando la app cargue, presioná Enter para continuar.")
        await asyncio.get_event_loop().run_in_executor(None, input)

        print("\n" + "="*60)
        print("CONFIGURANDO RECURRENCIA EN TODAS LAS TAREAS")
        print("="*60)

        ok = fail = 0
        for task_id, task_name, freq, interval, dtstart, last_ms, month_s in TASKS:
            url     = BASE_URL.format(task_id=task_id)
            payload = build_payload(freq, interval, dtstart, last_ms, month_s)

            frecuencia_label = {"DAILY": "Diario", "MONTHLY": "Mensual"}.get(freq, freq)
            print(f"\n  → {task_name}  [{frecuencia_label}]")

            status, text = await put_via_page(page, url, payload)

            if 200 <= status < 300:
                print(f"     [OK] HTTP {status}")
                ok += 1
            else:
                print(f"     [ERROR] HTTP {status}: {text[:200]}")
                fail += 1

        print(f"\n{'='*60}")
        print(f"Resultado: {ok} OK  |  {fail} errores")

        print("\nPresioná Enter para cerrar el navegador.")
        await asyncio.get_event_loop().run_in_executor(None, input)
        await browser.close()

if __name__ == "__main__":
    asyncio.run(main())
