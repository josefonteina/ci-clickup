@echo off
cd /d "C:\Users\Apolo\Desktop\Controles\claude\ci_clickup"

for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyy"') do set YEAR=%%i
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd"') do set TODAY=%%i

python renovar_tareas.py --empresa "APOLO IMPORT SA" --anio %YEAR% --excel ci_clickup.xlsx --desde %TODAY% >> logs\renovar_tareas.log 2>&1
python renovar_tareas.py --empresa "NEOMARKET SA"    --anio %YEAR% --excel ci_clickup.xlsx --desde %TODAY% >> logs\renovar_tareas.log 2>&1
