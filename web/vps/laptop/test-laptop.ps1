# Tests the laptop's part with the sftp program of Windows and a real file
# server, but without a network: Git for Windows brings that server along.
# Everything is made up and lies in one folder, which is removed at the end.
#
#   test-laptop.ps1              Anywhere on Windows. Opens no window and sets up nothing.
#   test-laptop.ps1 -WithTask    Also the setup, the daily task and the real window. GitHub only.
param([switch] $WithTask)
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
if ($WithTask -and $env:GITHUB_ACTIONS -ne 'true') { throw 'This part runs only at GitHub.' }

$Script = Join-Path $PSScriptRoot 'DROMEX-Backups.ps1'
$Place = Join-Path ([IO.Path]::GetTempPath()) ('dromex-laptop-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$Server = Join-Path $Place 'server'
$Port = 18231
New-Item -ItemType Directory -Path $Server | Out-Null
$env:DROMEX_NO_PAUSE = 'yes'
$failed = 0
$checks = 0

function Check([string] $What, $Got, $Expected) {
    $script:checks += 1
    $got = ConvertTo-Json -Compress -InputObject $Got; $expected = ConvertTo-Json -Compress -InputObject $Expected
    if ($got -ceq $expected) { Write-Host "  ok    $What" } else {
        $script:failed += 1
        Write-Host "  WRONG $What`n        got      $got`n        expected $expected"
        # On GitHub also as an annotation, which can be read without signing in.
        if ($env:GITHUB_ACTIONS -eq 'true') { Write-Host "::error title=Laptop::$What%0Agot      $("$got".Substring(0, [Math]::Min(300, "$got".Length)))%0Aexpected $expected" }
    }
}

# Stands where sftp stands: keeps what it was told, and lets the real sftp read the folder of "the server".
$fileServer = @("$env:ProgramFiles\Git\usr\lib\ssh\sftp-server.exe") | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $fileServer) { throw 'Git for Windows is needed for this test.' }
$short = (New-Object -ComObject Scripting.FileSystemObject).GetFile($fileServer).ShortPath.Replace('\', '/')
$shim = Join-Path $Place 'sftp.cmd'
Set-Content -LiteralPath $shim -Encoding ASCII -Value @"
@echo off
echo %* >> "$Place\told.txt"
if exist "$Place\closed" (echo Connection refused 1>&2 & exit /b 255)
:next
if "%~1"=="-b" set "batch=%~2"
shift
if not "%~1"=="" goto next
"$env:SystemRoot\System32\OpenSSH\sftp.exe" -q -b "%batch%" -D "$short -R -d $($Server.Replace('\', '/'))"
"@

# DROMEX itself: answers with the number in the file.
$site = Start-Job -ArgumentList $Port, $Place {
    param($Port, $Place)
    $listener = New-Object Net.HttpListener
    $listener.Prefixes.Add("http://127.0.0.1:$Port/")
    $listener.Start()
    while ($true) {
        $visit = $listener.GetContext()
        $visit.Response.StatusCode = [int] (Get-Content -LiteralPath (Join-Path $Place 'answer.txt'))
        $visit.Response.Close()
        if ($visit.Request.Url.AbsolutePath -eq '/stop') { break }
    }
}

function Get-Text([datetime] $Moment) { $Moment.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'") }
function Get-Name([datetime] $Moment) { $Moment.ToUniversalTime().ToString("'dromex-'yyyyMMdd'T'HHmmss'Z.backup'") }

# The server as it is on a good day, with these differences.
function Set-Server([hashtable] $Difference = @{}, [datetime] $Made = (Get-Date).AddMinutes(-10)) {
    Get-ChildItem -LiteralPath $Server | Remove-Item -Force
    $name = Get-Name $Made
    $file = Join-Path $Server $name
    $bytes = New-Object byte[] 300000
    (New-Object Random 7).NextBytes($bytes)
    [IO.File]::WriteAllBytes($file, $bytes)
    $lines = [ordered] @{
        format = '1'; release = '1.0.0'; newest = $name; made = (Get-Text $Made); bytes = $bytes.Length; sha256 = (Get-FileHash -LiteralPath $file).Hash.ToLower()
        free = '87'; tested = (Get-Text (Get-Date).AddHours(-9)); testedBackup = $name; testResult = 'good'
    }
    foreach ($key in $Difference.Keys) { $lines[$key] = $Difference[$key] }
    [IO.File]::WriteAllText((Join-Path $Server 'status.txt'), (($lines.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)`n" }) -join ''))
    Set-Content -LiteralPath (Join-Path $Place 'answer.txt') -Value '200'
    Remove-Item -LiteralPath (Join-Path $Place 'closed') -ErrorAction SilentlyContinue
    $name
}

$number = 0
function New-Laptop {
    $script:number += 1
    $laptop = Join-Path $Place "laptop $number"
    New-Item -ItemType Directory -Path $laptop | Out-Null
    Set-Content -LiteralPath (Join-Path $laptop 'settings.txt') -Value 'server=192.0.2.1', "ready=http://127.0.0.1:$Port/ready", "key=$Place\made up key"
    $laptop
}
# One daily run, without the window. Gives back the first words of each problem.
function Invoke-Day([string] $Laptop) {
    . $Script fetch -Folder $Laptop -Sftp $shim
    [void] (Get-FreshResult)
    $found = Get-Content -LiteralPath (Join-Path $Laptop 'result.json') -Raw | ConvertFrom-Json
    , @($found.problems | ForEach-Object { $_.what })
}
function Get-Backups([string] $Laptop) { , @(Get-ChildItem -LiteralPath $Laptop -File | Where-Object Name -like 'dromex-2*' | ForEach-Object Name) }

try {
    Set-Content -LiteralPath (Join-Path $Place 'answer.txt') -Value '200'

    Write-Host 'A good day'
    $name = Set-Server
    $laptop = New-Laptop
    Check 'nothing is wrong' (Invoke-Day $laptop) @()
    Check 'the newest backup is here' (Get-Backups $laptop) @($name)
    Check 'and it is whole' (Get-FileHash (Join-Path $laptop $name)).Hash (Get-FileHash (Join-Path $Server $name)).Hash
    $told = Get-Content -LiteralPath (Join-Path $Place 'told.txt') -Raw
    foreach ($word in 'BatchMode=yes', 'StrictHostKeyChecking=yes', 'IdentitiesOnly=yes', 'dromex-copies@192.0.2.1') { Check "the connection says $word" $told.Contains($word) $true }
    Remove-Item -LiteralPath (Join-Path $Place 'told.txt')
    Check 'the next look is good too' (Invoke-Day $laptop) @()
    Check 'and does not fetch the same one again' @(Get-Content -LiteralPath (Join-Path $Place 'told.txt')).Count 1

    Write-Host 'A damaged or missing copy'
    $older = Get-Name (Get-Date).AddDays(-1)
    $laptop = New-Laptop
    Set-Content -LiteralPath (Join-Path $laptop $older) -Value 'the copy of yesterday'
    [void] (Set-Server @{ sha256 = ('0' * 64) })
    Check 'a changed file is noticed' (Invoke-Day $laptop) @('The newest backup did not arrive whole, twice.')
    Check 'the copy of yesterday stays, the damaged one does not' (Get-Backups $laptop) @($older)
    [void] (Set-Server @{ bytes = 300001 })
    Check 'a file that is too short is noticed' (Invoke-Day $laptop) @('The newest backup did not arrive whole, twice.')
    $name = Set-Server
    Remove-Item -LiteralPath (Join-Path $Server $name)
    Check 'a missing file is noticed' (Invoke-Day $laptop) @('The newest backup did not arrive whole, twice.')
    $name = Set-Server
    Set-Content -LiteralPath (Join-Path $laptop $name) -Value 'half of it, from an interrupted day'
    Check 'a damaged file on the laptop is fetched again' (Invoke-Day $laptop) @()
    Check 'and is whole now' (Get-Item -LiteralPath (Join-Path $laptop $name)).Length 300000

    Write-Host 'Trouble on the server'
    $laptop = New-Laptop
    $made = (Get-Date).AddHours(-3)
    [void] (Set-Server @{} $made)
    Check 'no new backup for hours' ((Invoke-Day $laptop) -replace 'since .*', 'since') @('The server has made no new backup since')
    foreach ($case in @(
            @(@{ testResult = 'failed' }, 'The server tried to open its newest backup, and it does not work.'),
            @(@{ testResult = 'none'; tested = 'never' }, 'The server has never tested a backup.'),
            @(@{ tested = (Get-Text (Get-Date).AddHours(-40)) }, 'The server has not tested its backups since'),
            @(@{ free = '4' }, 'The disk of the server is almost full. Only 4% is free.'),
            @(@{ newest = '..\..\outside.txt' }, 'The report of the server cannot be read.'),
            @(@{ newest = '..\dromex-20261227T103005Z.backup' }, 'The report of the server cannot be read.'),
            @(@{ made = 'yesterday' }, 'The report of the server cannot be read.'),
            @(@{ free = 'x' }, 'The report of the server cannot be read.'))) {
        [void] (Set-Server $case[0])
        Check $case[1] ((Invoke-Day $laptop) -replace 'since .*', 'since') @($case[1])
    }
    [void] (Set-Server @{ free = '4'; testResult = 'failed' })
    Set-Content -LiteralPath (Join-Path $Place 'answer.txt') -Value '503'
    Check 'several problems are all named' (Invoke-Day $laptop).Count 3
    [void] (Set-Server)
    Set-Content -LiteralPath (Join-Path $Place 'answer.txt') -Value '503'
    Check 'DROMEX does not answer' (Invoke-Day $laptop) @('DROMEX does not answer on the internet.')

    Write-Host 'No connection'
    [void] (Set-Server)
    Set-Content -LiteralPath (Join-Path $Place 'closed') -Value ''
    $laptop = New-Laptop
    . $Script fetch -Folder $laptop -Sftp $shim
    function Test-Internet { $true }
    Check 'the internet works, but not the server' @((Invoke-Fetch).what) @('This laptop cannot reach the server.')
    function Test-Internet { $false }
    Check 'offline and no copy at all' @((Invoke-Fetch).what) @('This laptop has had no internet for days, so there is no new copy.')
    Set-Content -LiteralPath (Join-Path $laptop (Get-Name (Get-Date).AddDays(-2))) -Value 'two days old'
    Check 'offline for two days is no alarm' @(Invoke-Fetch).Count 0
    Get-ChildItem -LiteralPath $laptop -Filter 'dromex-2*' | Remove-Item
    Set-Content -LiteralPath (Join-Path $laptop (Get-Name (Get-Date).AddDays(-4))) -Value 'four days old'
    Check 'offline for four days is one' @((Invoke-Fetch).what) @('This laptop has had no internet for days, so there is no new copy.')

    Write-Host 'Which copies are kept'
    $names = @(foreach ($day in 0..500) { Get-Name ([datetime]::new(2026, 12, 27, 19, 0, 5, [DateTimeKind]::Utc)).AddDays(-$day) }) + (Get-Name ([datetime]::new(2026, 12, 27, 7, 0, 5, [DateTimeKind]::Utc))) + (Get-Name ([datetime]::new(2026, 12, 20, 7, 0, 5, [DateTimeKind]::Utc)))
    $rule = Join-Path $Place 'rule.mjs'
    $keep = ([Uri] (Resolve-Path (Join-Path $PSScriptRoot '..\..\apps\api\src\backup\keep.ts')).Path).AbsoluteUri
    [IO.File]::WriteAllText($rule, "import { backupsToDelete } from '$keep'; import { readFileSync } from 'node:fs'; console.log(backupsToDelete(readFileSync(process.argv[2], 'utf8').trim().split(/\s+/)).join('\n'));")
    [IO.File]::WriteAllLines((Join-Path $Place 'names.txt'), $names)
    $onServer = @(node $rule (Join-Path $Place 'names.txt')) | Sort-Object
    $here = @(Get-BackupsToDelete ($names + 'holiday.jpg' + 'status.txt')) | Sort-Object
    Check 'the laptop has the same rule as the server' ($here -join ' ') ($onServer -join ' ')
    Check 'it keeps 30 days, the second copy of today, and 10 months before those' ($names.Count - $here.Count) 41
    $laptop = New-Laptop
    foreach ($name in $names) { Set-Content -LiteralPath (Join-Path $laptop $name) -Value 'old' }
    Set-Content -LiteralPath (Join-Path $laptop 'my own file.txt') -Value 'mine'
    [void] (Set-Server @{ sha256 = ('0' * 64) })
    [void] (Invoke-Day $laptop)
    Check 'without a new whole copy nothing is taken away' (Get-Backups $laptop).Count $names.Count
    [void] (Set-Server)
    [void] (Invoke-Day $laptop)
    Check 'with one, the old ones go' ((Get-Backups $laptop).Count -lt 50) $true
    Check 'another file is never touched' ([string] (Get-Content -LiteralPath (Join-Path $laptop 'my own file.txt'))) 'mine'

    Write-Host 'The window'
    $laptop = New-Laptop
    foreach ($problems in @(), @(@{ what = 'Made up'; do = 'Nothing' })) {
        ConvertTo-Json -Depth 4 @{ time = (Get-Text (Get-Date)); lastCopy = (Get-Text (Get-Date)); problems = $problems } | Set-Content -LiteralPath (Join-Path $laptop 'result.json')
        $picture = Join-Path $Place "window $($problems.Count).png"
        & "$PSHOME\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File $Script show -Folder $laptop -Picture $picture
        Check "with $($problems.Count) problems it can be drawn" ((Test-Path -LiteralPath $picture) -and (Get-Item -LiteralPath $picture).Length -gt 20000) $true
    }

    if ($WithTask) {
        Write-Host 'The setup and the daily task'
        $laptop = Join-Path $Place 'DROMEX Backups'
        $name = Set-Server
        "192.0.2.1`nowner.example.test`n`n" | & "$PSHOME\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File $Script setup -Folder $laptop -Sftp $shim -At 03:15 | Out-Host
        Check 'the setup worked' $LASTEXITCODE 0
        Check 'the first copy is here' (Get-Backups $laptop) @($name)
        $rights = (Get-Acl -LiteralPath $laptop).Access
        Check 'only three may open the folder' @($rights).Count 3
        Check 'its key has no password question and is not in the folder' (Test-Path (Join-Path $laptop 'dromex-backups')) $false
        $task = Get-ScheduledTask -TaskName 'DROMEX Backups'
        Check 'the task runs every day' @($task.Triggers).Count 1
        Check 'also when the laptop was off at that time' $task.Settings.StartWhenAvailable $true
        Check 'and on its battery' $task.Settings.DisallowStartIfOnBatteries $false

        # The task has the real sftp and an address where nobody is: the alarm must come.
        Get-Process powershell | Where-Object MainWindowTitle -eq 'DROMEX Backups' | Stop-Process
        $before = (Get-Item -LiteralPath (Join-Path $laptop 'result.json')).LastWriteTimeUtc
        [Environment]::SetEnvironmentVariable('DROMEX_NO_PAUSE', 'yes', 'User')
        Start-ScheduledTask -TaskName 'DROMEX Backups'
        foreach ($wait in 1..60) { Start-Sleep -Seconds 5; if ((Get-ScheduledTask -TaskName 'DROMEX Backups').State -eq 'Ready') { break } }
        $after = Get-Item -LiteralPath (Join-Path $laptop 'result.json')
        Check 'the task looked by itself' ($after.LastWriteTimeUtc -gt $before) $true
        $said = @((Get-Content -LiteralPath $after.FullName -Raw | ConvertFrom-Json).problems | ForEach-Object { $_.what })
        Check 'and found the server missing' $said @('This laptop cannot reach the server.')
        $window = $null
        foreach ($wait in 1..12) { $window = Get-Process powershell -ErrorAction SilentlyContinue | Where-Object MainWindowTitle -eq 'DROMEX Backups'; if ($window) { break }; Start-Sleep -Seconds 5 }
        Check 'the window is open, also after the task has ended' ($null -ne $window) $true
        Start-Sleep -Seconds 25
        Check 'and it stays' (@(Get-Process powershell | Where-Object MainWindowTitle -eq 'DROMEX Backups').Count) 1
        (Get-Item -LiteralPath $after.FullName).LastWriteTimeUtc = [datetime]::UtcNow
        Start-Sleep -Seconds 30
        Check 'a newer look closes the old window' (@(Get-Process powershell | Where-Object MainWindowTitle -eq 'DROMEX Backups').Count) 0
        Unregister-ScheduledTask -TaskName 'DROMEX Backups' -Confirm:$false
    }
} finally {
    # A job that waits for a visitor cannot be stopped, so it gets one.
    try { [void] (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 -Uri "http://127.0.0.1:$Port/stop") } catch { $null = $_ }
    if (Wait-Job $site -Timeout 10) { Remove-Job $site }
    Remove-Item -LiteralPath $Place -Recurse -Force -ErrorAction SilentlyContinue
}
if ($failed -gt 0) { Write-Host "$failed checks are wrong."; exit 1 }
Write-Host 'All checks of the laptop part are good.'
if ($WithTask) { Write-Host "::notice title=Laptop::All $checks checks are good, with the daily task and the real window." }
