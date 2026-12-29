$ErrorActionPreference = "Stop"
$net = "$env:windir\Microsoft.NET\Framework64\v4.0.30319"
Push-Location $PSScriptRoot
try {
    if (Get-Command g++ -ErrorAction SilentlyContinue) {
        & "$PSScriptRoot\build-bridge.ps1"
    } elseif (!(Test-Path "$PSScriptRoot\GlassBridge.node")) {
        throw 'Build GlassBridge with LLVM-MinGW or provide the prebuilt module.'
    }
    & "$net\csc.exe" /nologo /target:exe /optimize+ /main:GlassDeskHost /out:GlassDeskNative.exe /reference:System.Drawing.dll /reference:System.Web.Extensions.dll "/reference:$net\System.Runtime.dll" "/reference:C:\Windows\System32\WinMetadata\Windows.Foundation.winmd" "/reference:C:\Windows\System32\WinMetadata\Windows.Media.winmd" "/reference:C:\Windows\System32\WinMetadata\Windows.Storage.winmd" NativeHost.cs DesktopSession.cs TaskbarSync.cs AudioCapture.cs MediaSession.cs
    if ($LASTEXITCODE) { throw "GlassDeskNative compilation failed" }
    & "$net\csc.exe" /nologo /target:exe /optimize+ /out:DesktopPositions.exe "/reference:$net\WPF\WindowsBase.dll" "/reference:$net\WPF\UIAutomationClient.dll" "/reference:$net\WPF\UIAutomationTypes.dll" /reference:System.Web.Extensions.dll DesktopPositions.cs
    if ($LASTEXITCODE) { throw "DesktopPositions compilation failed" }
    & "$net\csc.exe" /nologo /target:exe /optimize+ /out:IconExtractor.exe /reference:System.Drawing.dll IconExtractor.cs
    if ($LASTEXITCODE) { throw "IconExtractor compilation failed" }
} finally { Pop-Location }
