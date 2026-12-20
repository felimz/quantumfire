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
$qfNpmVersion = (Get-Content -LiteralPath (Join-Path $qfToolRoot '.npm-version') -Raw).Trim()
if ($qfNpmVersion -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid pinned npm version' }
if ((& (Join-Path $qfNodeDirectory 'npm.cmd') --version) -ne $qfNpmVersion) {
  if (!$Install) { throw 'Pinned npm is missing. Run . ./scripts/Use-Tools.ps1 -Install first.' }
  & (Join-Path $qfNodeDirectory 'npm.cmd') install --global --prefix $qfNodeDirectory "npm@$qfNpmVersion"
  if ($LASTEXITCODE -ne 0) { throw 'Could not install pinned npm' }
}
if ((& (Join-Path $qfNodeDirectory 'npm.cmd') --version) -ne $qfNpmVersion) { throw 'Pinned npm version mismatch' }
Write-Host "Using Node $qfNodeVersion from the project tools directory."
