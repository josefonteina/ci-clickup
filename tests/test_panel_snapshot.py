import json

import generar_snapshot_panel
import snapshot


def test_sin_cambios_si_la_version_publicada_coincide():
    assert snapshot.sin_cambios("2026-10-15T12:00:00+00:00", '"2026-10-15T12:00:00+00:00"') is True


def test_con_cambios_si_hubo_publicacion_nueva():
    assert snapshot.sin_cambios("2026-10-15T09:00:00+00:00", '"2026-10-15T12:00:00+00:00"') is False


def test_ante_la_duda_sirve_el_snapshot_completo():
    assert snapshot.sin_cambios("", '"2026-10-15T12:00:00+00:00"') is False
    assert snapshot.sin_cambios("2026-10-15T12:00:00+00:00", None) is False
    assert snapshot.sin_cambios("2026-10-15T12:00:00+00:00", "no-es-json{") is False


def test_la_clave_de_version_es_la_misma_en_el_script_y_en_el_endpoint():
    assert snapshot.SNAPSHOT_VERSION_KEY == generar_snapshot_panel.SNAPSHOT_VERSION_KEY


def test_la_version_que_escribe_el_script_la_entiende_el_endpoint():
    generated_at = "2026-10-15T12:00:00.123456+00:00"
    assert snapshot.sin_cambios(generated_at, json.dumps(generated_at)) is True


def test_el_prefijo_del_endpoint_es_el_mismo_que_escribe_el_script():
    import upstash_json
    assert snapshot.PREFIJO_GZIP == upstash_json.PREFIJO


def test_snapshot_comprimido_se_sirve_tal_cual_si_el_navegador_acepta_gzip():
    import gzip
    import upstash_json
    valor = {"generated_at": "2026-10-26T12:00:00+00:00", "instances": [{"cod": 61}]}
    cuerpo, encoding = snapshot.cuerpo_snapshot(upstash_json.comprimir(valor), "gzip, deflate, br")
    assert encoding == "gzip"
    assert json.loads(gzip.decompress(cuerpo)) == valor


def test_snapshot_comprimido_se_descomprime_si_el_cliente_no_acepta_gzip():
    import upstash_json
    valor = {"instances": [{"cod": 61}]}
    cuerpo, encoding = snapshot.cuerpo_snapshot(upstash_json.comprimir(valor), "")
    assert encoding is None
    assert json.loads(cuerpo) == valor


def test_snapshot_en_json_plano_de_antes_se_sirve_igual():
    cuerpo, encoding = snapshot.cuerpo_snapshot('{"instances": []}', "gzip")
    assert encoding is None
    assert json.loads(cuerpo) == {"instances": []}
