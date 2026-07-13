import sys
from unittest.mock import patch

import checklist_permisos


def _tarea(empresa, sucursal, correos):
    return {"empresa": empresa, "sucursal": sucursal, "correos": correos}


def test_build_checklist_agrupa_por_sucursal_y_junta_correos_unicos():
    tasks = [
        _tarea("NEOMARKET SA", "CDE", ["a@apolo.com.py"]),
        _tarea("NEOMARKET SA", "CDE", ["b@apolo.com.py", "a@apolo.com.py"]),
    ]
    checklist = checklist_permisos.build_checklist(tasks)
    assert checklist == {("NEOMARKET SA", "CDE"): ["a@apolo.com.py", "b@apolo.com.py"]}


def test_build_checklist_filtra_por_empresa():
    tasks = [
        _tarea("NEOMARKET SA", "CDE", ["a@apolo.com.py"]),
        _tarea("APOLO IMPORT SA", "MATRIZ", ["c@apolo.com.py"]),
    ]
    checklist = checklist_permisos.build_checklist(tasks, empresa="APOLO IMPORT SA")
    assert checklist == {("APOLO IMPORT SA", "MATRIZ"): ["c@apolo.com.py"]}


def test_build_checklist_omite_filas_sin_sucursal():
    tasks = [_tarea("NEOMARKET SA", "", ["a@apolo.com.py"])]
    checklist = checklist_permisos.build_checklist(tasks)
    assert checklist == {}


def test_print_checklist_lists_sucursal_and_correos(capsys):
    checklist = {("NEOMARKET SA", "CDE"): ["a@apolo.com.py", "b@apolo.com.py"]}
    checklist_permisos.print_checklist(checklist)
    out = capsys.readouterr().out
    assert "NEOMARKET SA" in out
    assert "CDE" in out
    assert "a@apolo.com.py, b@apolo.com.py" in out


def test_print_checklist_flags_sucursal_sin_responsable(capsys):
    checklist = {("NEOMARKET SA", "CDE"): []}
    checklist_permisos.print_checklist(checklist)
    out = capsys.readouterr().out
    assert "sin responsable" in out


def test_main_reads_excel_and_prints_checklist(monkeypatch, capsys):
    tasks = [_tarea("NEOMARKET SA", "CDE", ["a@apolo.com.py"])]
    monkeypatch.setattr(sys, "argv", ["checklist_permisos.py", "--excel", "dummy.xlsx"])

    with patch("checklist_permisos.parse_excel", return_value=tasks):
        checklist_permisos.main()

    out = capsys.readouterr().out
    assert "CDE" in out
    assert "a@apolo.com.py" in out
