[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$vercelConfigPath = Join-Path $projectRoot '.vercel\project.json'
$expectedProjectId = 'prj_8YvglEPYOVXcThTeth5thJV9Vxph'
$expectedOrgId = 'team_HUL6LZMLyz7jD2pPXif40Rgr'
$expectedProjectName = 'dominacrm'
$expectedTeamSlug = 'omaestrodaias-projects'
$expectedProductionUrl = 'https://dominacrm.vercel.app'

if (-not (Test-Path -LiteralPath $vercelConfigPath)) {
  throw 'O projeto nao esta vinculado a Vercel: .vercel/project.json nao foi encontrado.'
}

$vercelConfig = Get-Content -LiteralPath $vercelConfigPath -Raw | ConvertFrom-Json
if (
  $vercelConfig.projectId -ne $expectedProjectId -or
  $vercelConfig.orgId -ne $expectedOrgId -or
  $vercelConfig.projectName -ne $expectedProjectName
) {
  throw "Vinculo Vercel inesperado. Esperado: equipe OMaestrodaIA, projeto $expectedProjectName."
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
  Copy-Item -LiteralPath $vercelConfigPath -Destination (Join-Path $stageVercelPath 'project.json') -Force

  Write-Host "Publicando $expectedProjectName na equipe OMaestrodaIA..."
  & npx.cmd vercel@latest deploy --prod --yes --scope $expectedTeamSlug --cwd $stageRoot
  if ($LASTEXITCODE -ne 0) {
    throw "A Vercel recusou o deploy. Codigo de saida: $LASTEXITCODE."
  }

  Write-Host "Deploy concluido. URL oficial: $expectedProductionUrl"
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
