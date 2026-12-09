@echo off
rem Atualiza a base de custo do Monitor de Pacing (le o .env local; a senha nao sai do computador).
cd /d "%~dp0.."
python tools\sincronizar.py
if /i not "%~1"=="agendado" pause
