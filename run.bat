@echo off
rem Compila e abre o Flush para teste. Instala as dependências na primeira vez.
cd /d "%~dp0"
if not exist node_modules (
  call npm install || goto :erro
)
call npm run build || goto :erro
call npm start
exit /b 0

:erro
echo.
echo Falhou. Veja a mensagem acima.
pause
exit /b 1
