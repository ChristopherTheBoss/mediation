[CmdletBinding()]
param([switch]$BuildOnly, [switch]$ForMediation)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$output = Join-Path $root 'data\desktop-blur-demo'
$source = Join-Path $PSScriptRoot 'desktop-blur-demo.cpp'
$name = if ($ForMediation) { 'desktop-blur-underlay-v5' } else { 'desktop-blur-demo' }
$executable = Join-Path $output "$name.exe"
$object = Join-Path $output "$name.obj"
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
if (!(Test-Path -LiteralPath $vswhere)) { throw 'Visual Studio C++ Build Tools are required.' }
$installation = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$installation) { throw 'Visual Studio C++ Build Tools are required.' }

$compilerSetup = Join-Path $installation 'VC\Auxiliary\Build\vcvars64.bat'
$build = 'call "{0}" >nul && cl /nologo /std:c++20 /EHsc /O2 /MT /DUNICODE /D_UNICODE /Fo"{1}" /Fe"{2}" "{3}" /link /SUBSYSTEM:WINDOWS windowsapp.lib CoreMessaging.lib d2d1.lib user32.lib' -f $compilerSetup, $object, $executable, $source
New-Item -ItemType Directory -Path $output -Force | Out-Null
& $env:ComSpec /d /c $build
if ($LASTEXITCODE -ne 0) { throw 'The desktop blur demo could not be built.' }
if ($BuildOnly -or $ForMediation) { Write-Output $executable }
else { Start-Process -FilePath $executable }
