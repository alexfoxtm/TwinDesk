# TwinDesk - Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# callaudio.js, shellmenu.js: a sparse package registered for this user, its external location where
# TwinDesk is (again when its version differs, or with -Force). With -Remove, the package is taken
# away for this user instead (shellmenu.js, when the old full right-click menu is back: Msix, Version
# and Root are not needed). Prints {ok} or {error}.
param(
  [Parameter(Mandatory = $true)][string]$Name,
  [string]$Version,
  [string]$Msix,
  [string]$Root,
  [switch]$Force,
  [switch]$Remove
)
$ErrorActionPreference = 'Stop'
$out = @{}
try {
  if ($Remove) {
    $p = Get-AppxPackage -Name $Name
    if ($p) { $p | Remove-AppxPackage }
    $out.ok = $true
    ConvertTo-Json $out -Compress
    return
  }
  if (-not $Version -or -not $Msix -or -not $Root) { throw 'Version, Msix and Root are required' }
  $p = Get-AppxPackage -Name $Name
  if ($p -and ($Force -or "$($p.Version)" -ne $Version)) { $p | Remove-AppxPackage; $p = $null }
  if (-not $p) { Add-AppxPackage -Path $Msix -ExternalLocation $Root -ForceUpdateFromAnyVersion }
  $out.ok = $true
} catch { $out.error = $_.Exception.Message }
ConvertTo-Json $out -Compress
