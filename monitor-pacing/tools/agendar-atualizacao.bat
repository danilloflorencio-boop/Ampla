@echo off
rem Agenda a atualizacao diaria da base de custo no Agendador de Tarefas do Windows (todo dia as 7h).
schtasks /Create /F /SC DAILY /ST 07:00 /TN "Monitor de Pacing - atualizar dados" /TR "\"%~dp0atualizar-dados.bat\" agendado"
if errorlevel 1 (echo Nao consegui agendar. Tente clicar com o botao direito e "Executar como administrador".) else (echo Pronto: a base de custo sera atualizada todo dia as 7h, com o computador ligado.)
pause
