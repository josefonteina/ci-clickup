@echo off
cd /d "C:\Users\Apolo\Desktop\Controles\claude\ci_clickup"

set LOG="C:\Users\Apolo\Desktop\Controles\claude\ci_clickup\renovar_diario.log"

for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyy"') do set YEAR=%%i
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd"') do set TODAY=%%i

echo. >> %LOG%
echo ============================= >> %LOG%
echo %DATE% %TIME% >> %LOG%
echo ============================= >> %LOG%

"C:\Users\Apolo\AppData\Local\Programs\Python\Python313\python.exe" renovar_tareas.py ^
    --empresa "APOLO IMPORT SA" --anio %YEAR% --excel ci_clickup.xlsx --desde %TODAY% >> %LOG% 2>&1
echo Exitcode APOLO: %ERRORLEVEL% >> %LOG%

"C:\Users\Apolo\AppData\Local\Programs\Python\Python313\python.exe" renovar_tareas.py ^
    --empresa "NEOMARKET SA" --anio %YEAR% --excel ci_clickup.xlsx --desde %TODAY% >> %LOG% 2>&1
echo Exitcode NEOMARKET: %ERRORLEVEL% >> %LOG%
