$ErrorActionPreference = "Stop"
$net = "$env:windir\Microsoft.NET\Framework64\v4.0.30319"
Push-Location $PSScriptRoot
try {
    & "$net\csc.exe" /nologo /target:exe /optimize+ /out:DesktopSessionV4.exe /reference:System.Drawing.dll DesktopSession.cs
    if ($LASTEXITCODE) { throw "DesktopSessionV4 compilation failed" }
    & "$net\csc.exe" /nologo /target:exe /optimize+ /out:DesktopPositions.exe "/reference:$net\WPF\WindowsBase.dll" "/reference:$net\WPF\UIAutomationClient.dll" "/reference:$net\WPF\UIAutomationTypes.dll" /reference:System.Web.Extensions.dll DesktopPositions.cs
    if ($LASTEXITCODE) { throw "DesktopPositions compilation failed" }
    & "$net\csc.exe" /nologo /target:exe /optimize+ /out:IconExtractor.exe /reference:System.Drawing.dll IconExtractor.cs
    if ($LASTEXITCODE) { throw "IconExtractor compilation failed" }
    & "$net\csc.exe" /nologo /target:exe /optimize+ /out:AudioCapture.exe AudioCapture.cs
    if ($LASTEXITCODE) { throw "AudioCapture compilation failed" }
    & "$net\csc.exe" /nologo /target:exe /optimize+ /out:TaskbarSyncV11.exe /reference:System.Drawing.dll /reference:System.Web.Extensions.dll TaskbarSync.cs
    if ($LASTEXITCODE) { throw "TaskbarSyncV11 compilation failed" }
    & "$net\csc.exe" /nologo /target:exe /optimize+ /out:MediaSessionV2.exe /reference:System.Drawing.dll "/reference:$net\System.Runtime.dll" /reference:System.Web.Extensions.dll "/reference:C:\Windows\System32\WinMetadata\Windows.Foundation.winmd" "/reference:C:\Windows\System32\WinMetadata\Windows.Media.winmd" "/reference:C:\Windows\System32\WinMetadata\Windows.Storage.winmd" MediaSession.cs
    if ($LASTEXITCODE) { throw "MediaSessionV2 compilation failed" }
} finally { Pop-Location }
