# -*- coding: utf-8 -*-
"""
Configura la recurrencia en todas las tareas de Control Interno.
Usa el endpoint privado de ClickUp descubierto por intercepcion.

Puede usarse como script standalone o importarse desde create_tasks.py.

Estrategia (en orden):
  1. API key del .env directamente contra el frontdoor endpoint
  2. Playwright: interceptar request PUT al frontdoor cuando el usuario
     configura recurrencia en la UI -> captura el JWT exacto
  3. Input manual: el usuario pega el token copiado de DevTools

Uso standalone: python set_recurring.py
"""

import asyncio
import calendar
import os
import sys
import requests
from datetime import datetime, timezone
from playwright.async_api import async_playwright
from dotenv import load_dotenv

load_dotenv()

FRONTDOOR_URL = "https://frontdoor-prod-us-west-2-3.clickup.com/scheduling/v2/task/{task_id}/recur"

COMMON = {
    "periodically":                  False,
    "simple_settings":               True,
    "ignore_weekends":               False,
    "hours":                         20,
    "minutes":                       59,
    "create_new_task":               False,
    "recur_data":                    None,
    "status_type":                   1,
    "recur_new_status":              "pendiente",
    "recur_new_status_id":           "p90176162847_uQQYhAkm",
    "recur_on_schedule":             False,
    "reschedule_on_due_date_change": True,
    "timezone":                      "America/Asuncion",
}

# Tareas hardcodeadas para uso standalone (APOLO IMPORT SA 2026)
_STANDALONE_TASKS = [
    ("86e21qgrg", "Tarea 2:  Conciliacion Cuentas Banco",                  "Mensual",   2026),
    ("86e21qguc", "Tarea 29: Pagos de IPS",                                "Mensual",   2026),
    ("86e21qgv5", "Tarea 51: Verificacion de Arqueos de Tesoreria",        "Diario",    2026),
    ("86e21qgvt", "Tarea 61: Verificacion de cierres de cajeros",          "Diario",    2026),
    ("86e21qgwu", "Tarea 73: Verificacion de Jaulas de Vuelta de Reparto", "Diario",    2026),
    ("86e21qgxh", "Tarea 74: Auditoria de Carga",                          "Mensual",   2026),
    ("86e21qgy4", "Tarea 71: Inventario de facturas",                      "Semestral", 2026),
]


# ---------------------------------------------------------------------------
# Payload builder (exportable)
# ---------------------------------------------------------------------------

def build_recur_payload(freq: str, año: int) -> dict | None:
    """
    Construye el payload para el endpoint de recurrencia del frontdoor.
    freq: 'Diario', 'Mensual' (Semestral no soportado -> retorna None).
    año: año de inicio (ej. 2026).
    """
    if freq == "Diario":
        dtstart   = datetime(año, 1, 1, tzinfo=timezone.utc).strftime("%Y%m%dT000000Z")
        last_ms   = int(datetime(año, 1, 1, 23, 59, 59, tzinfo=timezone.utc).timestamp() * 1000)
        rrule     = f"DTSTART:{dtstart}\nRRULE:FREQ=DAILY;INTERVAL=1"
        month_s   = None
    elif freq == "Mensual":
        last_jan  = calendar.monthrange(año, 1)[1]          # 31 siempre
        dtstart   = datetime(año, 1, last_jan, tzinfo=timezone.utc).strftime("%Y%m%dT000000Z")
        last_ms   = int(datetime(año, 1, last_jan, 23, 59, 59, tzinfo=timezone.utc).timestamp() * 1000)
        rrule     = f"DTSTART:{dtstart}\nRRULE:FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=-1"
        month_s   = "last"
    elif freq == "Semestral":
        # Primer vencimiento: 30 de junio (fin del primer semestre)
        dtstart   = datetime(año, 6, 30, tzinfo=timezone.utc).strftime("%Y%m%dT000000Z")
        last_ms   = int(datetime(año, 6, 30, 23, 59, 59, tzinfo=timezone.utc).timestamp() * 1000)
        rrule     = f"DTSTART:{dtstart}\nRRULE:FREQ=MONTHLY;INTERVAL=6;BYMONTHDAY=-1"
        month_s   = "last"
    else:
        return None

    payload = dict(COMMON)
    payload["rrule"]             = rrule
    payload["last_recur_output"] = last_ms
    payload["month_setting"]     = month_s
    return payload


# ---------------------------------------------------------------------------
# HTTP helper
# ---------------------------------------------------------------------------

def send_put(task_id: str, payload: dict,
             auth_token: str = None, cookies: dict = None) -> tuple[int, str]:
    url     = FRONTDOOR_URL.format(task_id=task_id)
    headers = {"Content-Type": "application/json"}
    if auth_token:
        headers["Authorization"] = auth_token
    try:
        resp = requests.put(url, headers=headers, json=payload,
                            cookies=cookies, timeout=30)
        return resp.status_code, resp.text
    except Exception as exc:
        return 0, str(exc)


# ---------------------------------------------------------------------------
# Apply recurrence (exportable)
# ---------------------------------------------------------------------------

def apply_recurrence(task_records: list[tuple],
                     auth_token: str = None,
                     cookies: dict = None) -> tuple[int, int, int]:
    """
    Aplica recurrencia a una lista de tareas.

    task_records: lista de (task_id, task_name, freq, año)
      freq: 'Diario' | 'Mensual' | 'Semestral'
    Retorna (ok, fail, skipped).
    """
    ok = fail = skipped = 0
    for task_id, task_name, freq, año in task_records:
        payload = build_recur_payload(freq, año)
        if payload is None:
            print(f"  [SKIP] '{task_name}' ({freq}): frecuencia no soportada por el frontdoor")
            skipped += 1
            continue

        label = {"Diario": "Diario", "Mensual": "Mensual"}.get(freq, freq)
        print(f"\n  -> {task_name}  [{label}]")
        status, text = send_put(task_id, payload, auth_token, cookies)
        if 200 <= status < 300:
            print(f"     [OK] HTTP {status}")
            ok += 1
        else:
            print(f"     [ERROR] HTTP {status}: {text[:250]}")
            fail += 1
    return ok, fail, skipped


# ---------------------------------------------------------------------------
# Browser capture (exportable)
# ---------------------------------------------------------------------------

async def capture_from_browser() -> tuple[str | None, dict | None]:
    """
    Abre el navegador, el usuario configura recurrencia en la UI de ClickUp
    (disparando el PUT al frontdoor), el script intercepta ese request y
    captura el JWT exacto.
    Retorna (auth_token, cookies_dict).
    """
    captured = {}

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=False, slow_mo=50)
        context = await browser.new_context()
        page    = await context.new_page()

        async def on_request(req):
            url = req.url
            if "frontdoor-prod" in url and "recur" in url:
                auth = req.headers.get("authorization", "")
                print(f"\n  [FRONTDOOR] Request capturado!")
                print(f"    URL  : {url[:90]}")
                print(f"    Auth : {auth[:70] if auth else 'NINGUNO'}")
                if auth and "undefined" not in auth:
                    captured["token"]   = auth
                    captured["headers"] = dict(req.headers)
            elif "clickup.com" in url and not captured.get("token"):
                auth = req.headers.get("authorization", "")
                if auth and len(auth) > 10 and "undefined" not in auth and auth not in ("null", ""):
                    captured["token"] = auth

        page.on("request", on_request)

        print("Abriendo ClickUp...")
        await page.goto("https://app.clickup.com", wait_until="domcontentloaded")

        print()
        print("=" * 60)
        print("INSTRUCCIONES PARA CAPTURAR EL TOKEN:")
        print("  1. Logueate si es necesario")
        print("  2. Abri cualquier tarea de la lista CONTROLES")
        print("  3. Configura o edita la RECURRENCIA (cualquier valor)")
        print("  4. Guarda -> ese click dispara el request al frontdoor")
        print("  5. Volve aca y presiona Enter")
        print("=" * 60)
        loop = asyncio.get_running_loop()
        await loop.run_in_executor(None, input)

        # Fallback: buscar JWT (eyJ...) en localStorage
        if not captured.get("token"):
            print("Buscando JWT en localStorage...")
            jwt_raw = await page.evaluate("""() => {
                for (let i = 0; i < localStorage.length; i++) {
                    const key = localStorage.key(i);
                    const val = localStorage.getItem(key);
                    if (val && typeof val === 'string' && val.startsWith('eyJ')) {
                        return { key, val };
                    }
                }
                return null;
            }""")
            if jwt_raw:
                print(f"  [localStorage] JWT en '{jwt_raw['key']}': {jwt_raw['val'][:60]}...")
                captured["token"] = jwt_raw["val"]

        raw_cookies  = await context.cookies()
        cookies_dict = {c["name"]: c["value"] for c in raw_cookies} if raw_cookies else None

        print("Cerrando navegador...")
        await browser.close()

    return captured.get("token"), cookies_dict


# ---------------------------------------------------------------------------
# Standalone entry point
# ---------------------------------------------------------------------------

async def main():
    sys.stdout.reconfigure(encoding="utf-8")

    print("=" * 60)
    print("CONFIGURANDO RECURRENCIA - CONTROL INTERNO TAREAS")
    print("=" * 60)

    api_key = os.getenv("CLICKUP_API_KEY", "")
    if api_key:
        print(f"\n[1/3] Probando con API key del .env ({api_key[:20]}...)...")
        ok, fail, _ = apply_recurrence(_STANDALONE_TASKS, auth_token=api_key)
        if fail == 0:
            print(f"\n[EXITO] {ok}/{len(_STANDALONE_TASKS)} tareas configuradas con API key.")
            return
        print(f"  -> {fail} error(es) con API key. Intentando con token del navegador.\n")

    print("[2/3] Capturando auth token desde el navegador...")
    auth_token, cookies = await capture_from_browser()

    if auth_token or cookies:
        if auth_token:
            print(f"\nToken a usar: {auth_token[:70]}...")
        print("\n" + "=" * 60)
        print("Enviando PUTs con token del navegador...")
        print("=" * 60)
        ok, fail, _ = apply_recurrence(_STANDALONE_TASKS, auth_token=auth_token, cookies=cookies)
        if fail == 0:
            print(f"\n[EXITO] {ok}/{len(_STANDALONE_TASKS)} tareas configuradas.")
            return

        if cookies and auth_token:
            print(f"  -> {fail} error(es). Reintentando solo con cookies...")
            ok, fail, _ = apply_recurrence(_STANDALONE_TASKS, cookies=cookies)
            if fail == 0:
                print(f"\n[EXITO] {ok}/{len(_STANDALONE_TASKS)} con solo cookies.")
                return

        print(f"  -> {fail} error(es). Intentando con token manual.\n")

    print("[3/3] Captura automatica sin resultado.")
    print("Para obtener el token manualmente:")
    print("  1. Abri app.clickup.com en el navegador")
    print("  2. DevTools (F12) -> Network -> cualquier request -> Headers -> Authorization")
    print("  3. Copia el valor completo")
    auth_token = input("\nPega el token aqui (o Enter para salir): ").strip()
    if not auth_token:
        print("Sin token. Saliendo.")
        return

    print("\n" + "=" * 60)
    ok, fail, _ = apply_recurrence(_STANDALONE_TASKS, auth_token=auth_token)
    print(f"\nResultado final: {ok}/{len(_STANDALONE_TASKS)} OK  |  {fail} error(es)")


if __name__ == "__main__":
    asyncio.run(main())
