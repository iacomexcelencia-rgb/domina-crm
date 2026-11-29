[CmdletBinding()]
param([switch]$StageOnly)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$vercelConfigPath = Join-Path $projectRoot '.vercel\project.json'
$expectedProjectId = 'prj_8YvglEPYOVXcThTeth5thJV9Vxph'
$expectedOrgId = 'team_HUL6LZMLyz7jD2pPXif40Rgr'
$expectedProjectName = 'dominacrm'
$expectedTeamSlug = 'omaestrodaias-projects'
$expectedProductionUrl = 'https://dominacrm.vercel.app'
$knownHomologationProjectId = 'prj_NagfVHHK2UMvDQ8AmmrYgFx6j2xL'
$knownHomologationProjectName = 'domina-crm-homologacao'
$productionLinkPath = Join-Path $PSScriptRoot 'vercel-production-project.json'

if (-not (Test-Path -LiteralPath $vercelConfigPath)) {
  throw 'O projeto nao esta vinculado a Vercel: .vercel/project.json nao foi encontrado.'
}

$vercelConfig = Get-Content -LiteralPath $vercelConfigPath -Raw | ConvertFrom-Json
if (
  $vercelConfig.orgId -ne $expectedOrgId -or
  -not (
    ($vercelConfig.projectId -eq $expectedProjectId -and $vercelConfig.projectName -eq $expectedProjectName) -or
    ($vercelConfig.projectId -eq $knownHomologationProjectId -and $vercelConfig.projectName -eq $knownHomologationProjectName)
  )
) {
  throw 'Vinculo Vercel local inesperado. Somente DOMINA produção ou homologação da mesma equipe são aceitos.'
}

$productionLink = Get-Content -LiteralPath $productionLinkPath -Raw | ConvertFrom-Json
if (
  $productionLink.projectId -ne $expectedProjectId -or
  $productionLink.orgId -ne $expectedOrgId -or
  $productionLink.projectName -ne $expectedProjectName
) {
  throw 'Vínculo de produção inválido; deploy interrompido.'
}

$stageRoot = Join-Path ([IO.Path]::GetTempPath()) ("domina-vercel-deploy-" + [guid]::NewGuid().ToString('N'))
$stageVercelPath = Join-Path $stageRoot '.vercel'

try {
  New-Item -ItemType Directory -Path $stageRoot -Force | Out-Null

  $excludedDirectories = @(
    '.git',
    '.next',
    '.vercel',
    'node_modules',
    'coverage',
    '.mirror-sessions',
    '.local-imports',
    '.superpowers',
    '.codex-deploy',
    '.recovery',
    '.vitest-temp',
    'artifacts',
    'workers'
  )

  $robocopyArgs = @(
    $projectRoot,
    $stageRoot,
    '/E',
    '/NFL',
    '/NDL',
    '/NJH',
    '/NJS',
    '/NP',
    '/XD'
  ) + $excludedDirectories + @(
    '/XF',
    '.env*',
    'Dockerfile.mirror',
    'leads_evento_*.csv',
    '*.log',
    '*.tsbuildinfo'
  )

  & robocopy @robocopyArgs | Out-Null
  if ($LASTEXITCODE -gt 7) {
    throw "Falha ao preparar copia limpa para deploy. Robocopy: $LASTEXITCODE."
  }

  New-Item -ItemType Directory -Path $stageVercelPath -Force | Out-Null
  Copy-Item -LiteralPath $productionLinkPath -Destination (Join-Path $stageVercelPath 'project.json') -Force

  # Fingerprint the exact staged source, including existing uncommitted work.
  # Only paths + hashes are retained; environment files and backups are excluded above.
  $releaseFiles = Get-ChildItem -LiteralPath $stageRoot -File -Recurse | Sort-Object FullName | ForEach-Object {
    [ordered]@{ path = [IO.Path]::GetRelativePath($stageRoot, $_.FullName); sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash }
  }
  $releaseJson = $releaseFiles | ConvertTo-Json -Compress
  $sourceDigest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($releaseJson))).ToLowerInvariant()
  $releaseDir = Join-Path $projectRoot 'artifacts\releases'
  New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
  [IO.File]::WriteAllText((Join-Path $releaseDir "$sourceDigest.json"), $releaseJson)
  Write-Host "Publicando $expectedProjectName na equipe OMaestrodaIA... Fonte: $sourceDigest"
  $deployArgs = @('vercel@latest', 'deploy', '--prod', '--yes', '--scope', $expectedTeamSlug, '--cwd', $stageRoot, '--meta', "localSourceHash=$sourceDigest")
  if ($StageOnly) { $deployArgs += '--skip-domain' }
  & npx.cmd @deployArgs
  if ($LASTEXITCODE -ne 0) {
    throw "A Vercel recusou o deploy. Codigo de saida: $LASTEXITCODE."
  }

  if ($StageOnly) { Write-Host 'Build de produção preparado sem trocar o domínio. Verifique antes de promover.' }
  else { Write-Host "Deploy concluido. URL oficial: $expectedProductionUrl" }
}
finally {
  $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
  $resolvedStageRoot = [IO.Path]::GetFullPath($stageRoot)
  if (
    $resolvedStageRoot.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and
    (Split-Path -Leaf $resolvedStageRoot).StartsWith('domina-vercel-deploy-', [StringComparison]::OrdinalIgnoreCase)
  ) {
    Remove-Item -LiteralPath $resolvedStageRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
