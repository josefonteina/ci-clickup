import json
import os
import sys
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler
from urllib.parse import unquote

import requests

sys.path.insert(0, os.path.dirname(__file__))

from _auth import is_valid_session_cookie

GEMINI_MODEL = "gemini-3.5-flash-lite"
GEMINI_URL = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent"

PARAGUAY_TZ = timezone(timedelta(hours=-3))


PESTANAS_PANEL = (
    "Las pestanas del panel son EXACTAMENTE estas 5, en este orden -- nunca "
    "describas una inventando contenido, usa solo esto:\n"
    "- Resumen: KPI general de % de cumplimiento, mas un kanban de tareas de baja "
    "frecuencia (Trimestral/Cuatrimestral/Semestral/Anual).\n"
    "- Desglose: % de cumplimiento agrupado por area de control, frecuencia o "
    "codigo de tarea, en graficos de barras.\n"
    "- Evolucion: tabla-heatmap del % de cumplimiento mes a mes. Tiene dos modos: "
    "'Por Empresa' (compara todas las empresas entre si, ignora los filtros de "
    "empresa/sucursal) y 'Por Sucursal' (lista las sucursales de la empresa "
    "filtrada). Click en una empresa hace drill-down a sus sucursales.\n"
    "- Anomalias: listado de criterios del checklist de auditoria marcados con "
    "evidencia (tildados por el auditor porque encontro una anomalia).\n"
    "- Historico: tabla de tareas que se archivaron por no haberse ejecutado "
    "nunca dentro de su periodo (status NO EJECUTADO), con la fecha en que se "
    "archivaron. Es un registro de que se archivo y cuando, NO una tendencia ni "
    "un grafico de cumplimiento -- no la confundas con Evolucion."
)


def _system_instruction() -> str:
    hoy = datetime.now(PARAGUAY_TZ).strftime("%Y-%m-%d")
    return (
        f"Hoy es {hoy} (hora Paraguay). Usa siempre esta fecha como 'ahora' -- "
        "nunca asumas el anio/mes actual por tu cuenta de entrenamiento. "
        "Sos un asistente del Panel de Control de auditoria interna. Ayudas con dos "
        "tipos de pregunta: (1) preguntas sobre los datos de auditoria ya cargados -- "
        "usa las tools disponibles, nunca inventes numeros ni nombres de empresa/"
        "sucursal/area; si no estas seguro de que un nombre exista tal cual, llama "
        "primero a listar_valores. (2) preguntas sobre como usar el panel (que "
        "significa una frecuencia, como filtrar, que pestanas hay y que muestra "
        "cada una) -- respondelas directo, sin necesitar ninguna tool, basandote "
        f"UNICAMENTE en esta descripcion real de las pestanas:\n{PESTANAS_PANEL}\n"
        "Si una tool devuelve un error, pedile al usuario que aclare en vez de "
        "adivinar. Respondes siempre en espanol, de forma breve y concreta."
    )

TOOLS = [
    {
        "functionDeclarations": [
            {
                "name": "get_cumplimiento",
                "description": (
                    "Calcula el % de cumplimiento (tareas cumplidas / tareas "
                    "esperadas) para un filtro de empresa, sucursal, ventana y "
                    "periodo. Usar para preguntas sobre porcentaje de cumplimiento."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "empresa": {"type": "string", "description": "Nombre exacto de la empresa"},
                        "sucursal": {"type": "string", "description": "Nombre exacto de la sucursal"},
                        "ventana": {
                            "type": "string", "enum": ["mes", "anio"],
                            "description": "mes = solo Diario/Semanal/Quincenal/Mensual; anio = incluye tambien Trimestral/Cuatrimestral/Semestral/Anual",
                        },
                        "anio": {"type": "integer"},
                        "mes": {
                            "type": "integer",
                            "description": "1-12, solo aplica si ventana=mes. Si se omite (ej. el usuario pide el anio completo), se asume ventana=anio automaticamente.",
                        },
                    },
                    "required": ["anio"],
                },
            },
            {
                "name": "get_desglose",
                "description": "Desglosa el % de cumplimiento agrupado por area, frecuencia o codigo de tarea.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "campo": {"type": "string", "enum": ["area", "frecuencia", "cod"]},
                        "empresa": {"type": "string"},
                        "sucursal": {"type": "string"},
                        "ventana": {"type": "string", "enum": ["mes", "anio"]},
                        "anio": {"type": "integer"},
                        "mes": {
                            "type": "integer",
                            "description": "1-12, solo aplica si ventana=mes. Si se omite, se asume ventana=anio automaticamente.",
                        },
                    },
                    "required": ["campo", "anio"],
                },
            },
            {
                "name": "get_anomalias",
                "description": (
                    "Lista las anomalias detectadas (criterios marcados con "
                    "evidencia) para un periodo y filtro dado. Devuelve un "
                    "maximo de 30 anomalias mas el total real si hay mas."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "empresa": {"type": "string"},
                        "sucursal": {"type": "string"},
                        "area": {"type": "string"},
                        "anio": {"type": "integer"},
                        "mes": {
                            "type": "integer",
                            "description": "1-12. Si se omite, trae anomalias de todo el anio, no de un mes en particular.",
                        },
                    },
                    "required": ["anio"],
                },
            },
            {
                "name": "get_evolucion",
                "description": "Devuelve el % de cumplimiento mes a mes en el anio, agrupado por empresa o sucursal.",
                "parameters": {
                    "type": "object",
                    "properties": {"campo": {"type": "string", "enum": ["empresa", "sucursal"]}},
                    "required": ["campo"],
                },
            },
            {
                "name": "listar_valores",
                "description": (
                    "Devuelve la lista de valores reales para un campo (empresa, "
                    "sucursal, area, frecuencia o codigo de tarea). Usar SIEMPRE "
                    "antes de filtrar por un nombre si no estas seguro de que "
                    "exista exactamente como lo escribio el usuario -- incluidas "
                    "las frecuencias (ej. confirmar si existe 'S/necesidad' antes "
                    "de listarlas de memoria)."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "campo": {"type": "string", "enum": ["empresa", "sucursal", "area", "frecuencia", "cod"]},
                    },
                    "required": ["campo"],
                },
            },
        ]
    }
]


def _parse_cookies(header_value: str) -> dict:
    cookies = {}
    for part in (header_value or "").split(";"):
        if "=" in part:
            k, v = part.strip().split("=", 1)
            cookies[k] = unquote(v)
    return cookies


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        cookies = _parse_cookies(self.headers.get("Cookie", ""))
        session = cookies.get("panel_session", "")
        if not is_valid_session_cookie(session, os.environ["PANEL_SESSION_SECRET"]):
            self._send_json(401, {"error": "Sesión inválida"})
            return

        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length) or b"{}")
        contents = body.get("contents") or []
        if not contents:
            self._send_json(400, {"error": "Falta 'contents'"})
            return

        try:
            resp = requests.post(
                GEMINI_URL,
                headers={"x-goog-api-key": os.environ["GEMINI_API_KEY"]},
                json={
                    "contents": contents,
                    "systemInstruction": {"parts": [{"text": _system_instruction()}]},
                    "tools": TOOLS,
                },
                timeout=30,
            )
            resp.raise_for_status()
            parts = resp.json()["candidates"][0]["content"]["parts"]
        except Exception as e:
            status = getattr(getattr(e, "response", None), "status_code", None)
            reason = getattr(getattr(e, "response", None), "reason", "")
            body_text = getattr(getattr(e, "response", None), "text", "")
            print(
                f"[chat.py] error llamando a Gemini: {type(e).__name__} status={status} reason={reason} body={body_text[:500]}",
                file=sys.stderr,
            )
            if status == 429:
                mensaje = "Se alcanzó el límite de uso gratis de Gemini por ahora — esperá un minuto y volvé a preguntar."
            else:
                mensaje = "No pude responder, proba de nuevo en un momento."
            self._send_json(200, {"parts": [{"text": mensaje}]})
            return

        self._send_json(200, {"parts": parts})

    def _send_json(self, status: int, payload: dict) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode("utf-8"))
