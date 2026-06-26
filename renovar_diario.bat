@echo off
cd /d "C:\Users\Apolo\Desktop\Controles\claude\ci_clickup"

set LOG="C:\Users\Apolo\Desktop\Controles\claude\ci_clickup\renovar_diario.log"

echo. >> %LOG%
echo ============================= >> %LOG%
echo %DATE% %TIME% >> %LOG%
echo ============================= >> %LOG%

"C:\Users\Apolo\AppData\Local\Programs\Python\Python313\python.exe" renovar_tareas.py ^
    --empresa "APOLO IMPORT SA" ^
    --excel ci_clickup.xlsx >> %LOG% 2>&1

echo Exitcode: %ERRORLEVEL% >> %LOG%
