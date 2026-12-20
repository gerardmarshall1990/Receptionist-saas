# AlphaCall leads engine: can this Windows PC run it? Read-only; changes nothing.
#   Right-click PowerShell > Run as administrator, then:
#   powershell -ExecutionPolicy Bypass -File .\windows-check.ps1 [-Drive D]
param([string]$Drive = "C")

$fail = 0
function Check($name, $ok, $detail, $warnOnly = $false) {
  if ($ok) { Write-Host ("PASS  {0,-28} {1}" -f $name, $detail) -ForegroundColor Green }
  elseif ($warnOnly) { Write-Host ("WARN  {0,-28} {1}" -f $name, $detail) -ForegroundColor Yellow }
  else { Write-Host ("FAIL  {0,-28} {1}" -f $name, $detail) -ForegroundColor Red; $script:fail++ }
}

$os = Get-CimInstance Win32_OperatingSystem
$build = [int]$os.BuildNumber
Check "Windows version" ($build -ge 19045) "$($os.Caption) build $build (need Windows 10 22H2 / 19045+ or Windows 11)"

$ramGB = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
Check "RAM" ($ramGB -ge 7.5) "$ramGB GB (8 GB works with the low-memory mode: LOWMEM=1)"
Check "RAM for full mode" ($ramGB -ge 15.5) "16 GB+ runs 3 workers and parallel extraction; under 16 GB use LOWMEM=1" $true

$cpu = Get-CimInstance Win32_Processor
$cores = ($cpu | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum
Check "CPU threads" ($cores -ge 4) "$cores logical processors (minimum 4)"
Check "CPU virtualization" ([bool]($cpu | Select-Object -First 1).VirtualizationFirmwareEnabled -or (Get-CimInstance Win32_ComputerSystem).HypervisorPresent) `
  "must be enabled in BIOS/UEFI (Task Manager > Performance > CPU shows 'Virtualization: Enabled')"

$d = Get-PSDrive -Name $Drive -ErrorAction SilentlyContinue
$freeGB = if ($d) { [math]::Round($d.Free / 1GB) } else { 0 }
Check "Free disk on ${Drive}:" ($freeGB -ge 200) "$freeGB GB free (need 200 GB for crawled pages + database; put Docker's disk image here)"

$wsl = (wsl.exe --status 2>&1 | Out-String)
Check "WSL 2" ($LASTEXITCODE -eq 0 -and $wsl -match "2") "run 'wsl --install -d Ubuntu-24.04' if missing" $true

$docker = Get-Command docker -ErrorAction SilentlyContinue
Check "Docker Desktop" ([bool]$docker) "install Docker Desktop (WSL 2 engine) if missing" $true

$fw = Get-NetFirewallProfile | Where-Object { -not $_.Enabled }
Check "Windows Firewall on" (-not $fw) "all profiles should be enabled"

$ac = (powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE | Select-String "Current AC Power Setting Index" | Out-String)
Check "No sleep on AC power" ($ac -match "0x00000000") "the pipeline pauses while the PC sleeps: powercfg /change standby-timeout-ac 0" $true

if ($fail -eq 0) { Write-Host "`nThis PC can run the engine." -ForegroundColor Green }
else { Write-Host "`n$fail requirement(s) not met: fix those first." -ForegroundColor Red }
