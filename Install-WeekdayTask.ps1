param()
$ErrorActionPreference = 'Stop'
$personal = Test-Path -LiteralPath (Join-Path $PSScriptRoot 'personal.mode')
$app = if ($personal) { 'MaterialsDaily' } else { 'LabPapers' }
$name = "$app-Weekdays"
$exe = Join-Path $PSScriptRoot "$app.exe"
if (!(Test-Path -LiteralPath $exe -PathType Leaf)) {
    throw 'Run this script from the extracted application folder.'
}
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$existing = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
if ($existing) {
    if ($existing.Actions.Count -ne 1 -or $existing.Actions[0].Execute -ne $exe -or
        $existing.Actions[0].Arguments -ne '--scheduled' -or
        $existing.Principal.UserId -notin @($identity.Name, $identity.User.Value, ($identity.Name -split '\\')[-1])) {
        throw 'Task name already in use by another application, installation or account.'
    }
}
$action = New-ScheduledTaskAction -Execute $exe -Argument '--scheduled' -WorkingDirectory $PSScriptRoot
$principal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
$next = (Get-Date).Date.AddHours(12)
if ($next -le (Get-Date)) { $next = $next.AddDays(1) }
$trigger = New-ScheduledTaskTrigger -Weekly -WeeksInterval 1 -At $next -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 1) -RestartCount 1 -RestartInterval (New-TimeSpan -Minutes 10)
$task = New-ScheduledTask -Action $action -Principal $principal -Trigger $trigger -Settings $settings -Description "$app - weekday noon, current Windows user, saved topics and CLI settings."
Register-ScheduledTask -InputObject $task -TaskPath '\' -TaskName $name -Force:([bool]$existing) | Select-Object TaskName,State
Get-ScheduledTaskInfo -TaskName $name -TaskPath '\' | Select-Object TaskName,NextRunTime
