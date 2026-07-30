from datetime import datetime, timezone, timedelta
from archivar_no_ejecutadas import es_candidata, primer_dia_mes_actual, FRECUENCIAS_ARCHIVABLES, COD_EXCLUIDOS

CUTOFF = datetime(2026, 8, 1, tzinfo=timezone.utc)


def _task(status_type="open", due_date="1780000000000"):
    return {"status": {"type": status_type}, "due_date": due_date}


def test_es_candidata_true_para_frecuencia_archivable_abierta_y_vencida():
    assert es_candidata(_task(), "Diario", cod=61, cutoff=CUTOFF) is True


def test_es_candidata_false_para_frecuencia_no_archivable():
    assert es_candidata(_task(), "Trimestral", cod=80, cutoff=CUTOFF) is False


def test_es_candidata_false_para_frecuencia_bajo_demanda():
    assert es_candidata(_task(), "S/necesidad", cod=96, cutoff=CUTOFF) is False


def test_es_candidata_false_para_cod_excluido():
    assert es_candidata(_task(), "Mensual", cod=2, cutoff=CUTOFF) is False


def test_es_candidata_false_si_ya_esta_cerrada():
    assert es_candidata(_task(status_type="closed"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_candidata_false_si_no_tiene_due_date():
    assert es_candidata(_task(due_date=None), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_candidata_false_si_due_date_es_posterior_al_corte():
    # 1786838400000 ms == 2026-08-16, posterior al corte (2026-08-01)
    assert es_candidata(_task(due_date="1786838400000"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_frecuencias_archivables_no_incluye_baja_frecuencia_ni_bajo_demanda():
    assert FRECUENCIAS_ARCHIVABLES == {"Diario", "Semanal", "Quincenal", "Mensual"}


def test_cod_excluidos_incluye_tarea_2():
    assert 2 in COD_EXCLUIDOS


def test_primer_dia_mes_actual_devuelve_primer_dia_a_medianoche():
    ahora = datetime(2026, 8, 15, 14, 30, tzinfo=timezone(timedelta(hours=-3)))
    resultado = primer_dia_mes_actual(ahora)
    assert (resultado.year, resultado.month, resultado.day) == (2026, 8, 1)
    assert (resultado.hour, resultado.minute, resultado.second) == (0, 0, 0)
