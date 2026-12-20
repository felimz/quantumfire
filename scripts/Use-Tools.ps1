param([switch]$Install)
$ErrorActionPreference = 'Stop'
$qfToolRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$qfNodeVersion = (Get-Content -LiteralPath (Join-Path $qfToolRoot '.node-version') -Raw).Trim()
if ($qfNodeVersion -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid pinned Node version' }
$qfToolsDirectory = Join-Path $qfToolRoot '.workspace/tools'
$qfNodeName = "node-v$qfNodeVersion-win-x64"
$qfNodeDirectory = Join-Path $qfToolsDirectory $qfNodeName
$qfNodeExecutable = Join-Path $qfNodeDirectory 'node.exe'
if (!(Test-Path -LiteralPath $qfNodeExecutable)) {
  if (!$Install) { throw 'Pinned Node is missing. Run . ./scripts/Use-Tools.ps1 -Install first.' }
  if (![Environment]::Is64BitOperatingSystem) { throw 'This installer requires Windows x64' }
  New-Item -ItemType Directory -Path $qfToolsDirectory -Force | Out-Null
  $qfNodeArchiveName = "$qfNodeName.zip"
  $qfNodeArchive = Join-Path $qfToolsDirectory $qfNodeArchiveName
  $qfNodeDistribution = "https://nodejs.org/dist/v$qfNodeVersion"
  Invoke-WebRequest -Uri "$qfNodeDistribution/$qfNodeArchiveName" -OutFile $qfNodeArchive
  $qfNodeChecksums = (Invoke-WebRequest -Uri "$qfNodeDistribution/SHASUMS256.txt").Content
  $qfNodeChecksumLine = $qfNodeChecksums -split "\n" | Where-Object { $_.Trim().EndsWith("  $qfNodeArchiveName") }
  if (@($qfNodeChecksumLine).Count -ne 1) { throw 'Node archive checksum is unavailable' }
  $qfNodeExpectedHash = ($qfNodeChecksumLine.Trim() -split '\s+')[0]
  if ((Get-FileHash -LiteralPath $qfNodeArchive -Algorithm SHA256).Hash -ne $qfNodeExpectedHash) { throw 'Node archive checksum mismatch' }
  Expand-Archive -LiteralPath $qfNodeArchive -DestinationPath $qfToolsDirectory
}
if ((& $qfNodeExecutable --version) -ne "v$qfNodeVersion") { throw 'Pinned Node executable version mismatch' }
$env:Path = "$qfNodeDirectory;$env:Path"
$qfPackage = Get-Content -LiteralPath (Join-Path $qfToolRoot 'package.json') -Raw | ConvertFrom-Json
if ($qfPackage.packageManager -notmatch '^pnpm@(\d+\.\d+\.\d+)$') { throw 'Expected an exact pnpm packageManager pin' }
$qfPnpmVersion = $Matches[1]
$qfCorepack = Join-Path $qfNodeDirectory 'corepack.cmd'
$qfPnpm = Join-Path $qfNodeDirectory 'pnpm.cmd'
if ($Install) {
  & $qfCorepack enable --install-directory $qfNodeDirectory pnpm
  if ($LASTEXITCODE -ne 0) { throw 'Could not enable project-local pnpm' }
  & $qfCorepack "pnpm@$qfPnpmVersion" --version
  if ($LASTEXITCODE -ne 0) { throw 'Could not provision the pinned pnpm release' }
}
if (!(Test-Path -LiteralPath $qfPnpm)) { throw 'Run . ./scripts/Use-Tools.ps1 -Install first.' }
Push-Location -LiteralPath $qfToolRoot
try {
  if ((& $qfPnpm --version) -ne $qfPnpmVersion) { throw 'Pinned pnpm version mismatch' }
} finally {
  Pop-Location
}
Write-Host "Using Node $qfNodeVersion and pnpm $qfPnpmVersion from the project tools directory."
