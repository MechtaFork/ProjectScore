@echo off
chcp 65001 >nul
rem Прогон тестов всех проектов через ProjectScore (окна невидимы, пониженный приоритет).
rem Отчёт: папка "отчёты" рядом, файл тесты-ДАТА_ВРЕМЯ.md (обновляется после каждого проекта) и .json.
rem Только один проект или несколько: Прогон-тестов-всех-проектов.bat --only MiniRTSAi,TennisAi
cd /d "%~dp0"
start "" /belownormal /wait /b node tools\run-all-tests.js %*
echo.
echo Готово. Отчёт - в папке "%~dp0отчёты".
pause
