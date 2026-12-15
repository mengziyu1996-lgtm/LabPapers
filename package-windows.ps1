param([string]$Destination = (Join-Path $PSScriptRoot 'release'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (!(Test-Path -LiteralPath $Destination)) {
    New-Item -ItemType Directory -Path $Destination | Out-Null
}
$Destination = (Resolve-Path -LiteralPath $Destination).Path
$runtime = @(
    'analysis.mjs', 'body.mjs', 'body-source.mjs', 'engines.mjs', 'main.mjs',
    'models.mjs', 'oa.mjs', 'pdf.mjs', 'preferences.mjs', 'ranking.mjs',
    'report.mjs', 'sources.mjs', 'themes.json', 'package.json', 'package-lock.json',
    'Install-WeekdayTask.ps1', 'build.ps1', 'Desktop.cs', 'Settings.cs', 'Scheduler.cs'
)
# Stage known source files only. Existing data and CLI settings stay outside the archive.
foreach ($edition in 'ja','zh') {
    $app = if ($edition -eq 'ja') { 'LabPapers' } else { 'MaterialsDaily' }
    $filename = if ($edition -eq 'ja') { 'LabPapers-JA-Windows.zip' } else { 'MaterialsDaily-Windows.zip' }
    $folder = Join-Path $Destination $app
    $zip = Join-Path $Destination $filename
    if ((Test-Path -LiteralPath $folder) -or (Test-Path -LiteralPath $zip)) {
        throw 'Choose a new, empty output folder for this release.'
    }
    New-Item -ItemType Directory -Path $folder | Out-Null
    foreach ($file in $runtime) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $folder
    }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "docs\usage-$edition.md") -Destination (Join-Path $folder 'README.md')
    if ($edition -eq 'zh') {
        Set-Content -LiteralPath (Join-Path $folder 'personal.mode') -Value 'zh' -Encoding ascii
    }
    Push-Location -LiteralPath $folder
    try {
        npm.cmd ci --ignore-scripts --no-audit --no-fund --omit=dev
        if ($LASTEXITCODE -ne 0) {throw 'Dependency installation failed'}
        & .\build.ps1
        if (!(Test-Path -LiteralPath "$app.exe")) {throw 'Application build failed'}
    } finally { Pop-Location }
    [IO.Compression.ZipFile]::CreateFromDirectory($folder,$zip,[IO.Compression.CompressionLevel]::Optimal,$true)
    Get-FileHash -LiteralPath $zip -Algorithm SHA256
}
