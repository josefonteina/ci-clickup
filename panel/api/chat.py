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
        "significa una frecuencia, como filtrar, que pestanas hay) -- respondelas "
        "directo, sin necesitar ninguna tool. Si una tool devuelve un error, pedile "
        "al usuario que aclare en vez de adivinar. Respondes siempre en espanol, de "
        "forma breve y concreta."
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
                        "mes": {"type": "integer", "description": "1-12, solo aplica si ventana=mes"},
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
                        "mes": {"type": "integer"},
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
                        "mes": {"type": "integer"},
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
                    "sucursal o area). Usar SIEMPRE antes de filtrar por un "
                    "nombre si no estas seguro de que exista exactamente como "
                    "lo escribio el usuario."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {"campo": {"type": "string", "enum": ["empresa", "sucursal", "area"]}},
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
