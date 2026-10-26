# panel/api/snapshot.py
import base64
import gzip
import json
import os
import sys
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, unquote, urlparse

sys.path.insert(0, os.path.dirname(__file__))

from _auth import is_valid_session_cookie
from _upstash import UpstashClient

# generated_at del snapshot publicado. Lo escribe generar_snapshot_panel.py:publish_snapshot
# (constante con el mismo nombre alla): si se renombra, cambiar los dos juntos.
SNAPSHOT_VERSION_KEY = "panel:snapshot_generated_at"
# Marca de valor comprimido. Es upstash_json.PREFIJO de la raiz del repo, copiado porque Vercel
# despliega panel/ solo y no puede importarlo: si se cambia el formato, cambiar los dos juntos.
PREFIJO_GZIP = "gz:"


def sin_cambios(desde: str, version_raw) -> bool:
    """True si el panel ya tiene el snapshot publicado y no hace falta bajarlo de nuevo.

    desde es el generated_at que el navegador tiene en memoria; version_raw es el valor crudo de
    SNAPSHOT_VERSION_KEY (un JSON string). Ante cualquier duda (sin desde, clave ausente o
    ilegible) devuelve False: bajar el snapshot de mas cuesta bandwidth, quedarse con uno viejo
    seria un dato incorrecto.
    """
    if not desde or not version_raw:
        return False
    try:
        return json.loads(version_raw) == desde
    except (TypeError, ValueError):
        return False


def cuerpo_snapshot(raw: str, accept_encoding: str):
    """(bytes a enviar, Content-Encoding o None) para el valor crudo de panel:snapshot.

    El snapshot se guarda comprimido (ver upstash_json.py en la raiz): si el navegador acepta
    gzip se le manda el gzip tal cual y lo descomprime el, sin gastar CPU de la funcion. Si no,
    o si el valor es el JSON plano de antes de comprimir, se manda JSON plano.
    """
    if raw.startswith(PREFIJO_GZIP):
        comprimido = base64.b64decode(raw[len(PREFIJO_GZIP):])
        if "gzip" in (accept_encoding or "").lower():
            return comprimido, "gzip"
        return gzip.decompress(comprimido), None
    return raw.encode("utf-8"), None


def _parse_cookies(header_value: str) -> dict:
    cookies = {}
    for part in (header_value or "").split(";"):
        if "=" in part:
            k, v = part.strip().split("=", 1)
            cookies[k] = unquote(v)
    return cookies


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        cookies = _parse_cookies(self.headers.get("Cookie", ""))
        session = cookies.get("panel_session", "")

        if not is_valid_session_cookie(session, os.environ["PANEL_SESSION_SECRET"]):
            self._send_json(401, {"error": "Sesión inválida"})
            return

        upstash = UpstashClient(os.environ["UPSTASH_REDIS_REST_URL"], os.environ["UPSTASH_REDIS_REST_TOKEN"])

        # El auto-refresh manda ?desde=<generated_at que ya tiene>: si coincide con el publicado
        # se contesta sin leer los ~9 MB de panel:snapshot. Si la lectura de la version falla, se
        # sigue de largo y se sirve el snapshot completo, como antes de existir este atajo.
        desde = parse_qs(urlparse(self.path).query).get("desde", [""])[0]
        if desde:
            try:
                if sin_cambios(desde, upstash.get(SNAPSHOT_VERSION_KEY)):
                    self._send_json(200, {"sin_cambios": True})
                    return
            except Exception:
                pass

        try:
            raw = upstash.get("panel:snapshot")
        except Exception:
            self._send_json(502, {"error": "No se pudo cargar el panel, reintentar"})
            return

        if not raw:
            self._send_json(502, {"error": "No se pudo cargar el panel, reintentar"})
            return

        if not isinstance(raw, str):
            raw = json.dumps(raw)
        cuerpo, encoding = cuerpo_snapshot(raw, self.headers.get("Accept-Encoding", ""))
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        if encoding:
            self.send_header("Content-Encoding", encoding)
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)

    def _send_json(self, status: int, payload: dict) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode("utf-8"))
