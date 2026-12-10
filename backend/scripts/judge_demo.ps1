[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$apiUrl = 'http://localhost:8000'

# JSON escapes keep the request portable across Windows PowerShell and PowerShell 7.
$scenario = @'
{
  "name": "Bengaluru Peak Hour \u2014 Demo",
  "random_seed": 42,
  "store_count": 3,
  "rider_count": 30,
  "orders_per_day": 2000,
  "sku_count": 40,
  "scenario_duration_hours": 24,
  "baseline_policy": "nearest_store_first_available_rider",
  "include_demand_surge": true,
  "include_rain_disruption": true,
  "include_rider_shortage": false,
  "include_store_stock_out": true
}
'@

Push-Location -LiteralPath $repoRoot
try {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        throw 'Docker CLI is unavailable. Install and start Docker Desktop.'
    }
    docker info --format '{{.ServerVersion}}' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Docker is unreachable. Check Docker Desktop and daemon access.' }

    docker compose up -d --wait --wait-timeout 120 backend
    if ($LASTEXITCODE -ne 0) { throw 'The Docker Compose services did not become ready.' }
    docker compose exec -T backend alembic upgrade head
    if ($LASTEXITCODE -ne 0) { throw 'The database migration failed.' }

    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        $health = $null
        try {
            $health = Invoke-RestMethod -Uri "$apiUrl/api/v1/health" -TimeoutSec 3
        } catch {
            Write-Verbose $_.Exception.Message
        }
        if ($health.ready) { break }
        Start-Sleep -Seconds 1
    } while ([DateTime]::UtcNow -lt $deadline)
    if (-not $health.ready) { throw 'The backend health endpoint did not report ready.' }

    Write-Host 'Seeding demo data...'
    docker compose exec -T backend python /scripts/seed_demo_data.py
    if ($LASTEXITCODE -ne 0) { throw 'Demo data seeding failed.' }

    Write-Host 'Running and saving the seed-42 baseline and optimized comparison...'
    $savedRuns = $scenario | docker compose exec -T backend python /scripts/run_simulation.py --scenario - --ids-only
    if ($LASTEXITCODE -ne 0) { throw 'The paired comparison failed. Check the simulation run history and backend logs.' }
    $runIds = $savedRuns | ConvertFrom-Json

    Write-Host "Baseline run ID   $($runIds.baseline)"
    Write-Host "Optimized run ID  $($runIds.optimized)"
    Write-Host 'Dashboard         http://localhost:5173'
    Write-Host "API docs          $apiUrl/docs"
} finally {
    Pop-Location
}
