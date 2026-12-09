# 生成中だけ GPU クロックに上限をかけるためのタスクを登録する(管理者で1回だけ。管理者でなければ UAC で自分を起動し直す)。
# 上限ごとに「nvidia-smi -lgc 180,<MHz>」のタスク、ほかに解除(-rgc)のタスクを SYSTEM で登録し、このユーザーには実行だけを許す。
# アプリは schtasks /run でこれを起動する。中身はユーザーから書き換えられないので、管理者権限で任意のコマンドは動かせない。
#
#   powershell -ExecutionPolicy Bypass -File scripts\gpu-clock\register.ps1                 既定の上限(1900,2100,2300,2500)を登録
#   powershell -ExecutionPolicy Bypass -File scripts\gpu-clock\register.ps1 -Mhz 2200,2400  上限を指定して登録(前の分は消える)
#   powershell -ExecutionPolicy Bypass -File scripts\gpu-clock\register.ps1 -Remove         タスクを消して、上限も外す
param(
  [string]$Mhz = "1900,2100,2300,2500",
  [switch]$Remove,
  [string]$UserSid = ""
)
$ErrorActionPreference = "Stop"

if (-not $UserSid) { $UserSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value }
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  $argList = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"", "-Mhz", $Mhz, "-UserSid", $UserSid)
  if ($Remove) { $argList += "-Remove" }
  $p = Start-Process powershell -Verb RunAs -ArgumentList $argList -Wait -PassThru
  exit $p.ExitCode
}

$log = Join-Path $env:TEMP "comfy-pipeline-gpu-clock.log"
Start-Transcript -Path $log -Force | Out-Null
try {
  $smi = Join-Path $env:SystemRoot "System32\nvidia-smi.exe"
  if (-not (Test-Path $smi)) { throw "nvidia-smi が見つかりません: $smi" }

  $svc = New-Object -ComObject Schedule.Service
  $svc.Connect()
  $root = $svc.GetFolder("\")
  $prefix = "ComfyPipeline GPU Clock "

  $old = @($root.GetTasks(1) | Where-Object { $_.Name.StartsWith($prefix) } | ForEach-Object { $_.Name })
  foreach ($name in $old) { $root.DeleteTask($name, 0) }

  if ($Remove) {
    & $smi -rgc | Out-Null
    Write-Host "タスクを消して、クロック上限を外しました"
    exit 0
  }

  # SYSTEM・管理者は全権、このユーザーは読み取りと実行だけ
  $sddl = "D:(A;;FA;;;SY)(A;;FA;;;BA)(A;;FRFX;;;$UserSid)"

  function Register-SmiTask([string]$name, [string]$arguments, [string]$description) {
    $def = $svc.NewTask(0)
    $def.RegistrationInfo.Description = $description
    $def.Principal.RunLevel = 1
    $def.Settings.AllowDemandStart = $true
    $def.Settings.DisallowStartIfOnBatteries = $false
    $def.Settings.StopIfGoingOnBatteries = $false
    $def.Settings.ExecutionTimeLimit = "PT1M"
    $def.Settings.MultipleInstances = 0
    $action = $def.Actions.Create(0)
    $action.Path = $smi
    $action.Arguments = $arguments
    # 6: 作成または上書き / 5: サービスアカウント(SYSTEM で動き、画面にウィンドウを出さない)
    $root.RegisterTaskDefinition($name, $def, 6, "SYSTEM", $null, 5, $sddl) | Out-Null
  }

  $caps = @($Mhz -split "," | ForEach-Object { [int]$_.Trim() } | Sort-Object -Unique)
  foreach ($m in $caps) {
    if ($m -lt 1000 -or $m -gt 3500) { throw "上限は 1000〜3500MHz で指定してください: $m" }
    Register-SmiTask "${prefix}Cap $m" "-lgc 180,$m" "ComfyPipeline: 生成中だけ GPU クロックを $m MHz までにする"
  }
  Register-SmiTask "${prefix}Reset" "-rgc" "ComfyPipeline: GPU クロックの上限を外す"
  Write-Host ("登録しました: " + (($caps | ForEach-Object { "$_" + "MHz" }) -join ", ") + " と解除")
} catch {
  Write-Host "失敗しました: $_"
  exit 1
} finally {
  Stop-Transcript | Out-Null
}
