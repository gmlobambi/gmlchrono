@echo off
setlocal enabledelayedexpansion

echo ========================================
echo Téléchargement de Node.js Portable
echo ========================================
echo.

set NODE_VERSION=v20.11.0
set ARCHITECTURE=x64
set DOWNLOAD_URL=https://nodejs.org/dist/%NODE_VERSION%/node-%NODE_VERSION%-win-%ARCHITECTURE%.zip
set OUTPUT_DIR=node-portable
set ZIP_FILE=node-temp.zip

echo Version: %NODE_VERSION%
echo Architecture: %ARCHITECTURE%
echo.

REM Créer le dossier de destination
if not exist "%OUTPUT_DIR%" (
    mkdir "%OUTPUT_DIR%"
    echo [OK] Dossier '%OUTPUT_DIR%' cree
)

REM Télécharger avec PowerShell (disponible sur Windows 7+)
echo Telechargement en cours...
powershell -Command "& {Invoke-WebRequest -Uri '%DOWNLOAD_URL%' -OutFile '%ZIP_FILE%' -UseBasicParsing}"

if errorlevel 1 (
    echo [ERREUR] Echec du telechargement
    exit /b 1
)
echo [OK] Telechargement termine

REM Extraire avec PowerShell
echo Extraction en cours...
powershell -Command "& {Expand-Archive -Path '%ZIP_FILE%' -DestinationPath 'temp-extract' -Force}"

if errorlevel 1 (
    echo [ERREUR] Echec de l'extraction
    del "%ZIP_FILE%" 2>nul
    exit /b 1
)

REM Copier node.exe
powershell -Command "& {$nodeExe = Get-ChildItem -Path 'temp-extract' -Recurse -Filter 'node.exe' | Select-Object -First 1; if ($nodeExe) { Copy-Item -Path $nodeExe.FullName -Destination '%OUTPUT_DIR%\node.exe' -Force; exit 0 } else { exit 1 }}"

if errorlevel 1 (
    echo [ERREUR] node.exe introuvable
    rmdir /s /q "temp-extract" 2>nul
    del "%ZIP_FILE%" 2>nul
    exit /b 1
)
echo [OK] node.exe copie vers %OUTPUT_DIR%\

REM Nettoyage
del "%ZIP_FILE%" 2>nul
rmdir /s /q "temp-extract" 2>nul

echo.
echo ========================================
echo [OK] Node.js portable pret!
echo ========================================
echo.
echo Fichier cree: %OUTPUT_DIR%\node.exe
echo.
echo Vous pouvez maintenant compiler votre installeur Inno Setup.
echo.

pause