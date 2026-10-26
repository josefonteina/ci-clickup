import json

from upstash_json import PREFIJO, comprimir, descomprimir


def test_comprimir_y_descomprimir_devuelven_el_mismo_valor():
    valor = {"instances": [{"cod": 61, "sucursal": "CDE", "comentario": "Sobrante ñandú"}] * 50}
    raw = comprimir(valor)
    assert raw.startswith(PREFIJO)
    assert descomprimir(raw) == valor


def test_descomprimir_entiende_el_json_plano_de_antes_del_cambio():
    # Las claves escritas antes de comprimir tienen que seguir leyéndose: el primer run
    # después del deploy lee lo que dejó el anterior.
    assert descomprimir(json.dumps([{"cod": 61}])) == [{"cod": 61}]


def test_descomprimir_sin_valor_devuelve_none():
    assert descomprimir(None) is None
    assert descomprimir("") is None


def test_comprimir_achica_un_json_repetitivo():
    valor = [{"empresa": "NEOMARKET SA", "sucursal": "BOX ABASTO", "status": "EJECUTADO"}] * 1000
    assert len(comprimir(valor)) < len(json.dumps(valor)) / 5
