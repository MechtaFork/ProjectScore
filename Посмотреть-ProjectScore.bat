@echo off
rem Запускает сервер ProjectScore и открывает страницу в браузере.
rem Окно не закрывать, пока смотрите: закрыли окно - сервер остановился.
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Не найден Node.js. Поставьте Node 20 или новее. & pause & exit /b 1)
title ProjectScore
echo ProjectScore: сервер запускается, страница откроется сама.
echo Чтобы остановить, закройте это окно.
echo.
node bin\projectscore.js serve --open
echo.
pause
