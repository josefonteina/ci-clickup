"""Codificación de los valores grandes que se guardan en Upstash: JSON comprimido con gzip.

El plan gratis de Upstash corta TODOS los comandos (también las lecturas) al agotar el
ancho de banda mensual, y el panel quedó sin poder iniciar sesión el 2026-10-25. Lo que
consumía la cuota no era la cantidad de requests sino su tamaño: el snapshot (~9 MB) y el
cache de instancias viajaban como JSON plano en cada corrida y en cada carga del panel.
Comprimidos viajan un orden de magnitud menos.

Formato: PREFIJO + base64(gzip(json)). El base64 es porque la API REST de Upstash trabaja
con strings. descomprimir() entiende también el JSON plano de antes, así que no hace falta
migrar las claves: cada una se reescribe comprimida la próxima vez que se guarda.

panel/api/snapshot.py tiene su propia copia de PREFIJO (Vercel despliega panel/ solo, no
puede importar este módulo): si se cambia el formato, cambiar los dos juntos.
"""
import base64
import gzip
import json

PREFIJO = "gz:"


def comprimir(valor) -> str:
    crudo = json.dumps(valor, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return PREFIJO + base64.b64encode(gzip.compress(crudo, compresslevel=9)).decode("ascii")


def descomprimir(raw):
    """Valor guardado en Upstash (comprimido o JSON plano viejo) → objeto Python, o None si
    la clave no existe."""
    if not raw:
        return None
    if raw.startswith(PREFIJO):
        return json.loads(gzip.decompress(base64.b64decode(raw[len(PREFIJO):])).decode("utf-8"))
    return json.loads(raw)
