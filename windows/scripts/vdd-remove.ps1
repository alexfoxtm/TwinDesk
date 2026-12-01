# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Run elevated (vdd.js): removes the Extend tasks and — only if MacShare installed it —
# the Virtual Display Driver device and driver package. C:\VirtualDisplayDriver is left alone.
param([Parameter(Mandatory = $true)][string]$Log)
$ErrorActionPreference = 'Stop'
$HwId = 'Root\MttVDD'
try {
  $svc = New-Object -ComObject Schedule.Service
  $svc.Connect()
  $dir = Join-Path $env:ProgramData 'MacShare\vdd'
  if (Test-Path (Join-Path $dir 'installed-by-macshare')) {
    $devs = @(Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Where-Object { $_.HardwareID -contains $HwId })
    $infs = @(Get-CimInstance Win32_PnPSignedDriver | Where-Object { $devs.InstanceId -contains $_.DeviceID } | ForEach-Object { $_.InfName } | Sort-Object -Unique)
    foreach ($d in $devs) {
      & pnputil.exe /remove-device $d.InstanceId | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Could not remove the virtual display device ($LASTEXITCODE)" }
    }
    foreach ($i in $infs) {
      if ($i -notlike 'oem*.inf') { continue }
      & pnputil.exe /delete-driver $i /uninstall /force | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Could not remove the virtual display driver package ($LASTEXITCODE)" }
    }
    Remove-Item -Recurse -Force $dir
  }
  foreach ($folder in ($svc.GetFolder('\').GetFolders(0))) {
    if ($folder.Name -ne 'MacShare') { continue }
    $names = @('Extend on', 'Extend off')
    foreach ($name in $names) {
      if (@($folder.GetTasks(1) | Where-Object { $_.Name -eq $name }).Count) { $folder.DeleteTask($name, 0) }
    }
    if (@($folder.GetTasks(1) | Where-Object { $names -contains $_.Name }).Count) {
      throw 'The TwinDesk Extend tasks are still installed'
    }
  }
  Set-Content -LiteralPath $Log -Value 'ok' -Encoding UTF8
} catch {
  Set-Content -LiteralPath $Log -Value ('error: ' + $_.Exception.Message) -Encoding UTF8
}
