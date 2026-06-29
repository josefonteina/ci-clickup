@echo off
cd /d "C:\Users\Apolo\Desktop\Controles\claude\ci_clickup"
python renovar_tareas.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx >> logs\renovar_tareas.log 2>&1
