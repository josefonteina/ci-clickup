# panel/api/snapshot.py
import json
import os
import sys
from http.server import BaseHTTPRequestHandler
from urllib.parse import unquote

sys.path.insert(0, os.path.dirname(__file__))

from _auth import is_valid_session_cookie
from _upstash import UpstashClient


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
        try:
            raw = upstash.get("panel:snapshot")
        except Exception:
            self._send_json(502, {"error": "No se pudo cargar el panel, reintentar"})
            return

        if not raw:
            self._send_json(502, {"error": "No se pudo cargar el panel, reintentar"})
            return

        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(raw.encode("utf-8") if isinstance(raw, str) else json.dumps(raw).encode("utf-8"))

    def _send_json(self, status: int, payload: dict) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode("utf-8"))
