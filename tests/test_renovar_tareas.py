from renovar_tareas import evidencia_field_name, _es_sin_anomalias


def test_evidencia_field_name_simple_criterio():
    assert evidencia_field_name("Faltante") == "EVIDENCIA FALTANTE"


def test_evidencia_field_name_collapses_newline():
    criterio = "Diferencia entre Declaración vs sistema\nMonto Gs."
    assert evidencia_field_name(criterio) == "EVIDENCIA DIFERENCIA ENTRE DECLARACIÓN VS SISTEMA MONTO GS."


def test_evidencia_field_name_collapses_multiple_spaces():
    assert evidencia_field_name("Sobrante   de   caja") == "EVIDENCIA SOBRANTE DE CAJA"


def test_es_sin_anomalias_exact_match():
    assert _es_sin_anomalias("Sin anomalías") is True


def test_es_sin_anomalias_case_insensitive():
    assert _es_sin_anomalias("SIN ANOMALÍAS") is True


def test_es_sin_anomalias_with_padding_whitespace():
    assert _es_sin_anomalias("  sin anomalías  ") is True


def test_es_sin_anomalias_false_for_other_criterio():
    assert _es_sin_anomalias("Faltante") is False
