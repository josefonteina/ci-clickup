# panel/api/login.py
import json
import os
import sys
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.dirname(__file__))

from _auth import (
    check_password, make_session_cookie, is_rate_limited, register_failed_attempt,
    clear_failed_attempts,
)
from _upstash import UpstashClient


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        ip = self.client_address[0]
        upstash = UpstashClient(os.environ["UPSTASH_REDIS_REST_URL"], os.environ["UPSTASH_REDIS_REST_TOKEN"])

        if is_rate_limited(upstash, ip):
            self._send_json(429, {"error": "Demasiados intentos, esperá unos minutos."})
            return

        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length) or b"{}")
        password = body.get("password", "")

        if not check_password(password, os.environ["PANEL_PASSWORD"]):
            register_failed_attempt(upstash, ip)
            self._send_json(401, {"error": "Contraseña incorrecta"})
            return

        clear_failed_attempts(upstash, ip)
        cookie = make_session_cookie(os.environ["PANEL_SESSION_SECRET"])
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header(
            "Set-Cookie",
            f"panel_session={cookie}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=2592000",
        )
        self.end_headers()
        self.wfile.write(json.dumps({"ok": True}).encode("utf-8"))

    def _send_json(self, status: int, payload: dict) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode("utf-8"))
