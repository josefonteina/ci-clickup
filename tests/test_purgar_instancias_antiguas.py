from datetime import datetime, timezone, timedelta
import purgar_instancias_antiguas
from purgar_instancias_antiguas import (
    cutoff_actual, es_purgable, clave_natural,
    FRECUENCIAS_PURGABLES, COD_EXCLUIDOS, ESTADOS_PURGABLES, UMBRAL_DIAS, PARAGUAY_TZ,
)

CUTOFF = datetime(2026, 8, 1, tzinfo=timezone.utc)


def _task(status="ejecutado", due_date="1780000000000"):
    return {"status": {"status": status}, "due_date": due_date}


def test_frecuencias_purgables_no_incluye_baja_frecuencia_ni_bajo_demanda():
    assert FRECUENCIAS_PURGABLES == {"Diario", "Semanal", "Quincenal", "Mensual"}


def test_cod_excluidos_incluye_los_cinco_codigos():
    assert COD_EXCLUIDOS == {2, 10, 29, 159, 69}


def test_estados_purgables_incluye_ejecutado_y_no_ejecutado():
    assert ESTADOS_PURGABLES == {"ejecutado", "no ejecutado"}


def test_umbral_dias_es_60():
    assert UMBRAL_DIAS == 60


def test_cutoff_actual_resta_umbral_dias_a_ahora():
    ahora = datetime(2026, 8, 15, 14, 30, tzinfo=PARAGUAY_TZ)
    resultado = cutoff_actual(ahora)
    assert resultado == ahora - timedelta(days=60)


def test_cutoff_actual_usa_ahora_real_si_no_se_pasa_argumento():
    resultado = cutoff_actual()
    assert resultado.tzinfo is not None


def test_es_purgable_true_para_status_ejecutado_frecuencia_purgable_y_vencida():
    assert es_purgable(_task(status="ejecutado"), "Diario", cod=61, cutoff=CUTOFF) is True


def test_es_purgable_true_para_status_no_ejecutado():
    assert es_purgable(_task(status="no ejecutado"), "Mensual", cod=61, cutoff=CUTOFF) is True


def test_es_purgable_false_para_status_pendiente():
    assert es_purgable(_task(status="pendiente"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_purgable_false_para_status_en_ejecucion():
    assert es_purgable(_task(status="en ejecución"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_purgable_false_para_frecuencia_no_purgable():
    assert es_purgable(_task(), "Trimestral", cod=80, cutoff=CUTOFF) is False


def test_es_purgable_false_para_frecuencia_bajo_demanda():
    assert es_purgable(_task(), "S/necesidad", cod=96, cutoff=CUTOFF) is False


def test_es_purgable_false_para_cod_excluido():
    for cod in (2, 10, 29, 159, 69):
        assert es_purgable(_task(), "Mensual", cod=cod, cutoff=CUTOFF) is False


def test_es_purgable_false_si_no_tiene_due_date():
    assert es_purgable(_task(due_date=None), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_purgable_false_si_due_date_es_posterior_al_corte():
    # 1786838400000 ms == 2026-08-16, posterior al corte (2026-08-01)
    assert es_purgable(_task(due_date="1786838400000"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_clave_natural_devuelve_tupla_empresa_sucursal_cod_periodo():
    assert clave_natural("APOLO IMPORT SA", "CDE", 61, "2026-07-15") == ("APOLO IMPORT SA", "CDE", 61, "2026-07-15")
