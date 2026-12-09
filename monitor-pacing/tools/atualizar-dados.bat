@echo off
rem Atualiza a base de custo do Monitor de Pacing (le o .env local; a senha nao sai do computador).
cd /d "%~dp0.."
set "PY=python"
where python >nul 2>nul || set "PY=py"
%PY% -c "import psycopg2, tzdata" >nul 2>nul || (echo Instalando o que falta no Python, so na primeira vez... & %PY% -m pip install --quiet psycopg2-binary tzdata)
%PY% tools\sincronizar.py
if /i not "%~1"=="agendado" pause
