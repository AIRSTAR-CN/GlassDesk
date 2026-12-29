$ErrorActionPreference='Stop'
$version = (Get-Content -Raw (Join-Path $PSScriptRoot '..\package.json') | ConvertFrom-Json).devDependencies.electron
$headers = Join-Path $env:USERPROFILE ".electron-gyp\$version\include\node"
if (!(Test-Path "$headers\node_api.h")) { throw "Missing Electron $version Node-API headers in $headers" }
& g++ -std=c++17 -shared -static -O2 -s "-I$headers" "$PSScriptRoot\GlassBridge.cpp" -o "$PSScriptRoot\GlassBridge.node" -ldwmapi -lshell32 -lole32 -luser32
if ($LASTEXITCODE) { throw 'GlassBridge compilation failed' }
