<#
.SYNOPSIS
  Creates a clean source ZIP of AlgoGap OUTSIDE the project folder, then checks the ZIP's real entries.

.DESCRIPTION
  Never opens, prints, copies, moves or deletes .env. Files named .env or .env.* are excluded when copying
  (only .env.example is copied, on purpose). Also excluded: node_modules, .git, eval/results, logs,
  temporary files and earlier archives.

  After the ZIP is written, its entries are listed and checked. The script fails (exit code 1) and removes
  the ZIP it just created if:
    - an entry is .env (or .env.* other than .env.example), node_modules, .git or eval/results
    - a required file is missing
    - a text entry contains something that looks like a Groq API key (reported by entry name and line only)
    - .env.example does not have an empty GROQ_API_KEY= placeholder
  It uses tar.exe (built into Windows 10 and later) or, without tar, the .NET ZIP classes. No extra dependency.

.PARAMETER OutputPath
  Full path of the ZIP to create. Default: algogap-source-<date-time>.zip in the folder that contains the
  project folder. The path must be outside the project folder.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\create-clean-archive.ps1
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\create-clean-archive.ps1 -OutputPath C:\Temp\algogap-submission.zip
#>
[CmdletBinding()]
param(
  [string]$OutputPath
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

function Fail([string]$message) {
  Write-Host "FAIL: $message" -ForegroundColor Red
  exit 1
}

# ---------------------------------------------------------------- paths
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path.TrimEnd('\')
$projectName = Split-Path $projectRoot -Leaf
$parentDir   = Split-Path $projectRoot -Parent
if (-not $OutputPath) {
  $OutputPath = Join-Path $parentDir ("algogap-source-{0}.zip" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
}
$OutputPath = [IO.Path]::GetFullPath($OutputPath)
if (-not $OutputPath.ToLower().EndsWith('.zip')) { Fail "OutputPath must end in .zip: $OutputPath" }
if ($OutputPath.ToLower().StartsWith(($projectRoot + '\').ToLower())) {
  Fail "OutputPath must be outside the project folder ($projectRoot), so the archive can never include itself."
}
$outDir = Split-Path $OutputPath -Parent
if (-not (Test-Path -LiteralPath $outDir)) { Fail "The output folder does not exist: $outDir" }

Write-Host "Project folder : $projectRoot"
Write-Host "Archive        : $OutputPath"

# ---------------------------------------------------------------- .env.example in the project
$examplePath = Join-Path $projectRoot '.env.example'
if (-not (Test-Path -LiteralPath $examplePath)) { Fail '.env.example is missing from the project.' }
$exampleLines = @(Get-Content -LiteralPath $examplePath)
$keyLines = @($exampleLines | Where-Object { $_ -match '^\s*GROQ_API_KEY\s*=' })
if ($keyLines.Count -ne 1) { Fail '.env.example must contain exactly one GROQ_API_KEY= line.' }
if ($keyLines[0] -notmatch '^\s*GROQ_API_KEY\s*=\s*$') { Fail '.env.example must have an EMPTY GROQ_API_KEY= placeholder (a value was found; it is not shown).' }

# ---------------------------------------------------------------- stage a copy (robocopy; never touches .env)
$stage = Join-Path ([IO.Path]::GetTempPath()) ("algogap-clean-" + [Guid]::NewGuid().ToString('N'))
$stageRoot = Join-Path $stage $projectName
New-Item -ItemType Directory -Path $stageRoot -Force | Out-Null

try {
  # /XD: directory names are excluded at any depth; eval\results is given as a full path.
  # /XF: .env and every .env.* file (.env.example is copied separately below), logs, temp files, archives.
  $excludeDirs  = @('node_modules', '.git', (Join-Path $projectRoot 'eval\results'))
  $excludeFiles = @('.env', '.env.*', '*.log', 'npm-debug.log*', 'yarn-error.log*', '*.tmp', '*.temp', '*.bak', '*.swp', '*~',
                    '.DS_Store', 'Thumbs.db', 'desktop.ini', '*.zip', '*.7z', '*.rar', '*.tar', '*.tgz', '*.gz')
  $robocopyArgs = @($projectRoot, $stageRoot, '/E', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/XD') + $excludeDirs + @('/XF') + $excludeFiles
  & robocopy @robocopyArgs | Out-Null
  $rc = $LASTEXITCODE
  # Robocopy: 0-7 mean success (1 = files copied); 8 and above mean at least one failure.
  if ($rc -ge 8) { Fail "robocopy failed with exit code $rc." }

  Copy-Item -LiteralPath $examplePath -Destination (Join-Path $stageRoot '.env.example')

  # Defence in depth: nothing env-like may have reached the staging copy.
  $staged = @(Get-ChildItem -LiteralPath $stageRoot -Recurse -Force -File)
  $leaked = @($staged | Where-Object { ($_.Name -eq '.env') -or ($_.Name -like '.env.*' -and $_.Name -ne '.env.example') })
  if ($leaked.Count) { Fail "an env file reached the staging copy ($($leaked.Count) file(s)); nothing was archived." }

  # ---------------------------------------------------------------- write the ZIP
  if (Test-Path -LiteralPath $OutputPath) { Remove-Item -LiteralPath $OutputPath -Force }
  $tar = Get-Command tar.exe -ErrorAction SilentlyContinue
  if ($tar) {
    # -a picks the format from the .zip extension; entries get forward-slash paths and keep dotfiles.
    & $tar.Source -a -c -f $OutputPath -C $stage $projectName
    if ($LASTEXITCODE -ne 0) { Fail "tar.exe failed with exit code $LASTEXITCODE." }
  } else {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::CreateFromDirectory($stage, $OutputPath, [IO.Compression.CompressionLevel]::Optimal, $false)
  }
} finally {
  if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
}

# ---------------------------------------------------------------- verify the ZIP's actual entries
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$problems = New-Object System.Collections.Generic.List[string]
$prefix = "$projectName/"
$zip = [IO.Compression.ZipFile]::OpenRead($OutputPath)
try {
  $entries = @($zip.Entries)
  $names = @($entries | ForEach-Object { $_.FullName -replace '\\', '/' })
  $files = @($names | Where-Object { -not $_.EndsWith('/') })

  foreach ($n in $names) {
    $segments = $n.TrimEnd('/') -split '/'
    $leaf = $segments[-1]
    if ($leaf -eq '.env' -or ($leaf -like '.env.*' -and $leaf -ne '.env.example')) { $problems.Add("forbidden env file in archive: $n") }
    if ($segments -contains 'node_modules') { $problems.Add("node_modules in archive: $n") }
    if ($segments -contains '.git')         { $problems.Add(".git in archive: $n") }
    if ($n -match '(^|/)eval/results(/|$)') { $problems.Add("eval/results in archive: $n") }
    if ($leaf -match '\.(log|zip|7z|rar|tgz|gz)$') { $problems.Add("log or archive file in archive: $n") }
  }

  $required = @('.env.example', '.gitignore', 'package.json', 'package-lock.json', 'README.md',
                'server/index.js', 'server/lib/groqClient.js', 'server/data/presets.js', 'server/data/drills.js',
                'public/index.html', 'public/app.js', 'public/styles.css',
                'eval/benchmark.js', 'eval/smoke.js', 'eval/data/cases.js', 'eval/data/blind.js',
                'eval/PILOT_PROTOCOL.md', 'scripts/release-check.js', 'scripts/create-clean-archive.ps1')
  foreach ($r in $required) { if ($files -notcontains ($prefix + $r)) { $problems.Add("required file missing from archive: $r") } }

  # Key-like text in text entries. Only the entry name and line number are reported, never the text.
  $textExt = '\.(js|json|md|csv|html|css|txt|ps1|example|yml|yaml|ts|cjs|mjs)$'
  $scanned = 0
  foreach ($e in $entries) {
    $n = $e.FullName -replace '\\', '/'
    if ($n.EndsWith('/')) { continue }
    $leaf = ($n -split '/')[-1]
    if (-not ($leaf -match $textExt -or $leaf -eq '.gitignore' -or $leaf -notmatch '\.')) { continue }
    if ($e.Length -gt 5MB) { $problems.Add("text entry too large to scan: $n"); continue }
    $reader = New-Object IO.StreamReader($e.Open())
    try { $text = $reader.ReadToEnd() } finally { $reader.Dispose() }
    $scanned++
    $lineNo = 0
    foreach ($line in ($text -split "`r`n|`n|`r")) {
      $lineNo++
      if ($line -match 'gsk_[A-Za-z0-9]{20,}') { $problems.Add("Groq-key-like text in $n line $lineNo") }
      if ($line -match '^\s*GROQ_API_KEY\s*=\s*[^\s#]') { $problems.Add("GROQ_API_KEY with a value in $n line $lineNo") }
    }
    if ($leaf -eq '.env.example' -and $text -notmatch '(?m)^\s*GROQ_API_KEY\s*=\s*$') { $problems.Add('.env.example in the archive has no empty GROQ_API_KEY= placeholder') }
  }
} finally {
  $zip.Dispose()
}

if ($problems.Count) {
  Remove-Item -LiteralPath $OutputPath -Force -ErrorAction SilentlyContinue
  foreach ($p in $problems) { Write-Host "  - $p" -ForegroundColor Red }
  Fail "the archive did not pass its checks and was deleted ($($problems.Count) problem(s))."
}

$hash = (Get-FileHash -LiteralPath $OutputPath -Algorithm SHA256).Hash
Write-Host ''
Write-Host 'OK: clean archive created and verified.' -ForegroundColor Green
Write-Host ("  Path    : {0}" -f $OutputPath)
Write-Host ("  Size    : {0:N1} KB" -f ((Get-Item -LiteralPath $OutputPath).Length / 1KB))
Write-Host ("  Files   : {0} (text files scanned for keys: {1})" -f $files.Count, $scanned)
Write-Host ("  SHA256  : {0}" -f $hash)
Write-Host '  Excluded: .env and .env.* (except .env.example), node_modules, .git, eval/results, logs, temp files, archives.'
Write-Host '  Note    : this archive has no .git, so it cannot show whether a key was ever committed. Check git history separately.'
exit 0
