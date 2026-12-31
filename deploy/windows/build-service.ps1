[CmdletBinding()]
param(
    [string]$OutputDirectory = (Join-Path $PSScriptRoot 'build'),
    [string]$NodeExe = (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
)
$ErrorActionPreference = 'Stop'
$source = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw 'The .NET Framework C# compiler is required.' }
if (Test-Path -LiteralPath $OutputDirectory) { throw 'Choose a new, empty build directory.' }
$nodeVersion = & $NodeExe -p 'process.versions.node'
if ($LASTEXITCODE -or [version]$nodeVersion -lt [version]'22.17.0') { throw 'Node.js 22.17 or newer is required.' }
$output = (New-Item -Path $OutputDirectory -ItemType Directory).FullName
$exe = Join-Path $output 'SiteService.exe'
& $compiler /nologo /optimize+ /target:exe /reference:System.ServiceProcess.dll "/out:$exe" (Join-Path $PSScriptRoot 'SiteService.cs')
if ($LASTEXITCODE -ne 0) { throw 'Windows service compilation failed.' }
Copy-Item -LiteralPath $NodeExe -Destination (Join-Path $output 'node.exe')
$scripts = @('deploy\windows\site-host.mjs','server\https-access.mjs','server\lib\security-middleware.mjs')
foreach ($name in $scripts) {
    $dest = Join-Path $output $name
    New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $source $name) -Destination $dest
}
$hashes = [ordered]@{}
foreach ($name in @('SiteService.exe','node.exe') + $scripts) {
    $hashes[$name] = (Get-FileHash -LiteralPath (Join-Path $output $name) -Algorithm SHA256).Hash
}
$hashes | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $output 'hashes.json') -Encoding UTF8
Write-Output $output
