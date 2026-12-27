# DROMEX: the copies of the server's backups on this laptop (DEC-720).
#
#   setup   Prepares this laptop once: a key that can only read the backups, and a task for every day.
#   fetch   What the task does: fetches the newest backup, checks it, and warns when something is wrong.
#   look    The same, and shows the result also when all is well.
#   show    The window itself. Used by the two above.
#
# The backups stay locked here. Their password is not on this laptop.
# Written for the PowerShell 5.1 that is part of Windows. Nothing is installed.
param(
    [ValidateSet('setup', 'fetch', 'look', 'show')] [string] $Action = 'look',
    [string] $Folder = 'C:\DROMEX Backups',
    [ValidatePattern('^\d\d:\d\d$')] [string] $At = '20:00',
    [string] $Sftp = "$env:SystemRoot\System32\OpenSSH\sftp.exe",
    # For the tests: a picture of the window instead of the window.
    [string] $Picture = ''
)
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

$TaskName = 'DROMEX Backups'
$Result = Join-Path $Folder 'result.json'
$Log = Join-Path $Folder 'log.txt'
$BackupName = '^dromex-\d{8}T\d{6}Z\.backup$'

function Write-Log([string] $Text) {
    Add-Content -LiteralPath $Log -Encoding UTF8 -Value ('{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $Text)
    $lines = @(Get-Content -LiteralPath $Log -Encoding UTF8)
    if ($lines.Count -gt 2000) { Set-Content -LiteralPath $Log -Encoding UTF8 -Value $lines[-1000..-1] }
}

# Lines like name=value, as the server writes them.
function Read-Values([string] $Path) {
    $values = @{}
    foreach ($line in @(Get-Content -LiteralPath $Path -Encoding UTF8)) {
        $place = $line.IndexOf('=')
        if ($place -gt 0) { $values[$line.Substring(0, $place)] = $line.Substring($place + 1) }
    }
    $values
}

function Get-Moment([string] $Text) {
    $styles = [Globalization.DateTimeStyles]'AssumeUniversal, AdjustToUniversal'
    $moment = [datetime]::MinValue
    if ([datetime]::TryParseExact($Text, "yyyy-MM-dd'T'HH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture, $styles, [ref] $moment)) { $moment } else { $null }
}
function Get-MomentOfName([string] $Name) { Get-Moment ($Name -replace '^dromex-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z\.backup$', '$1-$2-$3T$4:$5:$6Z') }
function Format-Moment([datetime] $Moment) { $Moment.ToLocalTime().ToString('d MMMM yyyy, HH:mm', [Globalization.CultureInfo]::InvariantCulture) }

# The same rule as on the server (web/apps/api/src/backup/keep.ts): all of two
# days, the last one of each of 30 days, and the last one of each of 12 months.
# The newest backup says what time it is, so a wrong clock deletes nothing.
function Get-BackupsToDelete([string[]] $Names) {
    $backups = @($Names | Where-Object { $_ -match $BackupName -and $null -ne (Get-MomentOfName $_) } | Sort-Object -Descending)
    if ($backups.Count -eq 0) { return }
    $newest = Get-MomentOfName $backups[0]
    $days = @{}; $months = @{}
    foreach ($name in $backups) {
        $day = $name.Substring(7, 8); $month = $name.Substring(7, 6)
        $keep = ($newest - (Get-MomentOfName $name)).TotalHours -le 48
        if (-not $days.ContainsKey($day)) { $days[$day] = 1; if ($days.Count -le 30) { $keep = $true } }
        if (-not $months.ContainsKey($month)) { $months[$month] = 1; if ($months.Count -le 12) { $keep = $true } }
        if (-not $keep) { $name }
    }
}

# Fetches one file from the one folder this key can read.
function Get-FromServer($Settings, [string] $Name, [string] $Target) {
    $batch = Join-Path $Folder 'new\commands.txt'
    [IO.File]::WriteAllText($batch, ('get "{0}" "{1}"' -f $Name, $Target.Replace('\', '/')) + "`n")
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = $Sftp
    $start.Arguments = ('-q -F none -o BatchMode=yes -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 ' +
        '-i "{0}" -b "{1}" "dromex-copies@{2}"') -f $Settings['key'], $batch, $Settings['server']
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $program = [Diagnostics.Process]::Start($start)
    $said = $program.StandardError.ReadToEndAsync()
    $program.StandardOutput.ReadToEndAsync() | Out-Null
    if (-not $program.WaitForExit(45 * 60 * 1000)) { $program.Kill(); $program.WaitForExit() }
    if ($program.ExitCode -eq 0 -and (Test-Path -LiteralPath $Target)) { return $true }
    Write-Log ("Could not fetch {0}: {1}" -f $Name, ($said.Result -replace '\s+', ' ').Trim())
    $false
}

function Test-Internet {
    try { [bool] (Get-NetConnectionProfile | Where-Object { $_.IPv4Connectivity -eq 'Internet' -or $_.IPv6Connectivity -eq 'Internet' }) } catch { $true }
}

function Test-Answer([string] $Address) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    foreach ($try in 1..3) {
        try { if ((Invoke-WebRequest -UseBasicParsing -TimeoutSec 20 -Uri $Address).StatusCode -eq 200) { return $true } } catch { Write-Log "DROMEX does not answer: $($_.Exception.Message)" }
        if ($try -lt 3) { Start-Sleep -Seconds $Pause }
    }
    $false
}

function New-Problem([string] $What, [string] $Do) { [pscustomobject] @{ what = $What; do = $Do } }
# The command on a line of its own, so that it can be read and copied.
$AskServer = "Sign in to the server and type:`nsudo dromex status"

# What the server says about itself.
function Get-ServerProblems($Status) {
    $now = [datetime]::UtcNow
    $made = Get-Moment $Status['made']
    if (($now - $made).TotalHours -ge 2) { New-Problem "The server has made no new backup since $(Format-Moment $made)." $AskServer }
    $tested = Get-Moment $Status['tested']
    if ($Status['testResult'] -eq 'failed') { New-Problem 'The server tried to open its newest backup, and it does not work.' $AskServer }
    elseif ($null -eq $tested) { New-Problem 'The server has never tested a backup.' $AskServer }
    elseif (($now - $tested).TotalHours -ge 36) { New-Problem "The server has not tested its backups since $(Format-Moment $tested)." $AskServer }
    if ([int] $Status['free'] -lt 15) { New-Problem "The disk of the server is almost full. Only $($Status['free'])% is free." 'Ask for help soon. DROMEX stops when the disk is full.' }
}

function Test-Status($Status) {
    foreach ($name in 'newest', 'made', 'bytes', 'sha256', 'free', 'tested', 'testResult') { if (-not $Status.ContainsKey($name)) { return $false } }
    # These become the name of a file here, so nothing else is accepted.
    ($Status['format'] -eq '1') -and ($Status['newest'] -match $BackupName) -and ($Status['bytes'] -match '^\d{1,12}$') -and ($Status['sha256'] -match '^[0-9a-f]{64}$') -and
        ($Status['free'] -match '^\d{1,3}$') -and ($null -ne (Get-Moment $Status['made']))
}

function Test-Whole([string] $Path, $Status) {
    (Test-Path -LiteralPath $Path) -and ((Get-Item -LiteralPath $Path).Length -eq [long] $Status['bytes']) -and
        ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -eq $Status['sha256'])
}

function Get-NewestHere {
    $names = @(Get-ChildItem -LiteralPath $Folder -File | Where-Object { $_.Name -match $BackupName } | Sort-Object Name -Descending)
    if ($names.Count -gt 0) { Get-MomentOfName $names[0].Name } else { $null }
}

# Fetches, checks and tidies. Gives back what is wrong; nothing when all is well.
function Invoke-Fetch {
    $settings = Read-Values (Join-Path $Folder 'settings.txt')
    $new = Join-Path $Folder 'new'
    New-Item -ItemType Directory -Force -Path $new | Out-Null
    Get-ChildItem -LiteralPath $new -File | Remove-Item -Force

    $report = Join-Path $new 'status.txt'
    $reached = $false
    foreach ($try in 1..3) {
        if (Get-FromServer $settings 'status.txt' $report) { $reached = $true; break }
        if ($try -lt 3) { Start-Sleep -Seconds $Pause }
    }
    if (-not $reached) {
        if (Test-Internet) { return New-Problem 'This laptop cannot reach the server.' "Does the internet work here? Then sign in to the server and type:`nsudo dromex status" }
        $last = Get-NewestHere
        if ($null -eq $last -or ([datetime]::UtcNow - $last).TotalDays -ge 3) { return New-Problem 'This laptop has had no internet for days, so there is no new copy.' 'Connect it to the internet and look again.' }
        Write-Log 'No internet. The next try is tomorrow.'
        return
    }
    $status = Read-Values $report
    if (-not (Test-Status $status)) { return New-Problem 'The report of the server cannot be read.' $AskServer }

    $target = Join-Path $Folder $status['newest']
    if (-not (Test-Whole $target $status)) {
        $arrived = Join-Path $new $status['newest']
        $whole = $false
        foreach ($try in 1..2) {
            Remove-Item -LiteralPath $arrived -Force -ErrorAction SilentlyContinue
            if ((Get-FromServer $settings $status['newest'] $arrived) -and (Test-Whole $arrived $status)) { $whole = $true; break }
        }
        if ($whole) {
            Move-Item -LiteralPath $arrived -Destination $target -Force
            Write-Log "Fetched $($status['newest']), $($status['bytes']) bytes, whole."
        } else {
            Remove-Item -LiteralPath $arrived -Force -ErrorAction SilentlyContinue
            New-Problem 'The newest backup did not arrive whole, twice.' 'Is the disk of this laptop full? If not, look again in an hour.'
        }
    }
    # Only when a whole one is there. Otherwise every old one is still needed.
    if (Test-Whole $target $status) {
        foreach ($old in @(Get-BackupsToDelete @(Get-ChildItem -LiteralPath $Folder -File | ForEach-Object Name))) {
            Remove-Item -LiteralPath (Join-Path $Folder $old) -Force
            Write-Log "Old, taken away: $old"
        }
    }
    Get-ServerProblems $status
    if (-not (Test-Answer $settings['ready'])) { New-Problem 'DROMEX does not answer on the internet.' $AskServer }
}

function Get-FreshResult {
    try { $problems = @(Invoke-Fetch) } catch {
        Write-Log "Stopped by surprise: $($_.Exception.Message) ($($_.InvocationInfo.ScriptLineNumber))"
        $problems = @(New-Problem 'The daily copy stopped by surprise.' "Look at the end of this file:  $Log")
    }
    $last = Get-NewestHere
    [pscustomobject] @{
        time = [datetime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
        lastCopy = $(if ($null -eq $last) { '' } else { $last.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'") })
        problems = @($problems)
    } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $Result -Encoding UTF8
    foreach ($problem in $problems) { Write-Log "PROBLEM: $($problem.what)" }
    if ($problems.Count -eq 0) { Write-Log 'All is well.' }
    $problems.Count
}

# ------------------------------------------------------------------ the window

function Show-Result {
    Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
    $written = (Get-Item -LiteralPath $Result).LastWriteTimeUtc
    $found = Get-Content -LiteralPath $Result -Raw -Encoding UTF8 | ConvertFrom-Json
    $problems = @($found.problems)
    $last = Get-Moment $found.lastCopy
    $lastText = if ($null -eq $last) { 'There is no copy on this laptop yet.' } else { "Your last good copy on this laptop is from $(Format-Moment $last)." }
    $bad = $problems.Count -gt 0

    [xml] $page = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="DROMEX Backups" Width="600" SizeToContent="Height" ResizeMode="NoResize" WindowStartupLocation="CenterScreen" Background="#F5F2EC" FontFamily="Segoe UI" FontSize="15">
  <StackPanel x:Name="Page" Margin="28,24,28,24" Background="#F5F2EC">
    <TextBlock x:Name="Heading" FontSize="24" FontWeight="SemiBold" Foreground="#173F67" TextWrapping="Wrap"/>
    <TextBlock x:Name="LastCopy" Margin="0,6,0,14" Foreground="#17212B" TextWrapping="Wrap"/>
    <StackPanel x:Name="Problems"/>
    <TextBlock x:Name="Again" Margin="0,4,0,18" Foreground="#4C5966" TextWrapping="Wrap"/>
    <StackPanel Orientation="Horizontal">
      <Button x:Name="Shut" Content="Close" MinWidth="130" MinHeight="42" Margin="0,0,12,0" Background="#173F67" Foreground="White" BorderBrush="#173F67" FontWeight="SemiBold" IsDefault="True" IsCancel="True"/>
      <Button x:Name="CopyText" Content="Copy this text" MinWidth="150" MinHeight="42" Background="White" Foreground="#173F67" BorderBrush="#173F67" FontWeight="SemiBold"/>
    </StackPanel>
  </StackPanel>
</Window>
'@
    $window = [Windows.Markup.XamlReader]::Load((New-Object Xml.XmlNodeReader $page))
    $part = { param($name) $window.FindName($name) }
    $text = New-Object Text.StringBuilder
    $heading = if ($bad) { 'Your DROMEX backups need attention' } else { 'Your DROMEX backups are well' }
    (& $part 'Heading').Text = $heading
    (& $part 'LastCopy').Text = $lastText
    [void] $text.AppendLine($heading).AppendLine($lastText)
    foreach ($problem in $problems) {
        $card = New-Object Windows.Controls.Border -Property @{ Background = 'White'; BorderBrush = '#C84B31'; BorderThickness = 1; CornerRadius = 10; Padding = '16,12,16,12'; Margin = '0,0,0,12' }
        $lines = New-Object Windows.Controls.StackPanel
        $what = New-Object Windows.Controls.TextBlock -Property @{ Text = $problem.what; FontWeight = 'SemiBold'; Foreground = '#A33A23'; TextWrapping = 'Wrap' }
        $do = New-Object Windows.Controls.TextBlock -Property @{ Text = $problem.do; Foreground = '#17212B'; TextWrapping = 'Wrap'; Margin = '0,4,0,0' }
        [void] $lines.Children.Add($what); [void] $lines.Children.Add($do)
        $card.Child = $lines
        [void] (& $part 'Problems').Children.Add($card)
        [void] $text.AppendLine("- $($problem.what) $($problem.do)")
    }
    (& $part 'Again').Text = if ($bad) { 'This window comes back every day until it is solved. The copies you already have stay safe.' } else { 'The newest backup of the server is here and whole. The server tested its backups, and DROMEX answers.' }

    (& $part 'Shut').Add_Click({ $window.Close() }.GetNewClosure())
    $said = $text.ToString()
    (& $part 'CopyText').Add_Click({ [Windows.Clipboard]::SetText($said) }.GetNewClosure())

    if ($Picture -ne '') {
        $content = & $part 'Page'
        $window.Content = $null
        $content.Margin = '0'; $frame = New-Object Windows.Controls.Border -Property @{ Background = '#F5F2EC'; Padding = '28,24,28,24'; Width = 600; Child = $content }
        [Windows.Documents.TextElement]::SetFontFamily($frame, 'Segoe UI'); [Windows.Documents.TextElement]::SetFontSize($frame, 15)
        $frame.Measure((New-Object Windows.Size 600, ([double]::PositiveInfinity)))
        $frame.Arrange((New-Object Windows.Rect (New-Object Windows.Point 0, 0), $frame.DesiredSize))
        $frame.UpdateLayout()
        $bitmap = New-Object Windows.Media.Imaging.RenderTargetBitmap ([int] (2 * $frame.ActualWidth)), ([int] (2 * $frame.ActualHeight)), 192, 192, ([Windows.Media.PixelFormats]::Pbgra32)
        $bitmap.Render($frame)
        $encoder = New-Object Windows.Media.Imaging.PngBitmapEncoder
        $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
        $stream = [IO.File]::Create($Picture)
        try { $encoder.Save($stream) } finally { $stream.Dispose() }
        return
    }

    # It stays until it is closed. When a later look has another result, that one gets its own window.
    $clock = New-Object Windows.Threading.DispatcherTimer -Property @{ Interval = [timespan]::FromSeconds(20) }
    $file = $Result
    $clock.Add_Tick({ if ((Get-Item -LiteralPath $file).LastWriteTimeUtc -ne $written) { $window.Close() } }.GetNewClosure())
    $clock.Start()
    $window.Topmost = $true
    [void] $window.ShowDialog()
}

function Open-Window {
    $own = Join-Path $Folder 'DROMEX-Backups.ps1'
    Start-Process -FilePath "$PSHOME\powershell.exe" -WindowStyle Hidden -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File "{0}" show -Folder "{1}"' -f $own, $Folder)
}

# ------------------------------------------------------------------ once

function Invoke-Setup {
    if (-not (Test-Path -LiteralPath $Sftp)) { throw 'The OpenSSH client of Windows is missing. Settings, System, Optional features, OpenSSH Client.' }
    $server = (Read-Host 'The number of the server (as in: ssh dromex@NUMBER)').Trim()
    if ($server -notmatch '^[A-Za-z0-9.:-]{3,100}$') { throw 'That is not the number of a server.' }
    $address = (Read-Host 'The address of the dashboard (as in: owner.example.com)').Trim() -replace '^https://', '' -replace '/$', ''
    if ($address -notmatch '^[a-z0-9.-]{4,100}$') { throw 'That is not an address.' }

    New-Item -ItemType Directory -Force -Path $Folder | Out-Null
    # In C:\ every user of the laptop could change a new folder. Here only you, Windows and the administrators can.
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    & "$env:SystemRoot\System32\icacls.exe" $Folder /inheritance:r /grant:r "*${me}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'The folder could not be protected.' }
    $own = Join-Path $Folder 'DROMEX-Backups.ps1'
    if ($PSCommandPath -ne $own) { Copy-Item -LiteralPath $PSCommandPath -Destination $own -Force }

    $key = Join-Path $env:USERPROFILE '.ssh\dromex-backups'
    if (-not (Test-Path -LiteralPath $key)) {
        New-Item -ItemType Directory -Force -Path (Split-Path $key) | Out-Null
        & "$env:SystemRoot\System32\OpenSSH\ssh-keygen.exe" -q -t ed25519 -N '""' -C dromex-laptop -f $key
        if ($LASTEXITCODE -ne 0) { throw 'The key could not be made.' }
    }
    Set-Content -LiteralPath (Join-Path $Folder 'settings.txt') -Encoding UTF8 -Value "server=$server", "ready=https://$address/ready", "key=$key"
    Set-Content -LiteralPath (Join-Path $Folder 'Look now.cmd') -Encoding ASCII -Value '@powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0DROMEX-Backups.ps1" look -Folder "%~dp0."'

    $line = (Get-Content -LiteralPath "$key.pub" -Raw).Trim()
    Set-Clipboard -Value $line
    Write-Host ''
    Write-Host 'This line is copied. It is not a secret:'
    Write-Host $line
    Write-Host ''
    Write-Host 'Now on the server type:  sudo dromex laptop      and paste the line there.'
    [void] (Read-Host 'Then come back here and press Enter')

    $count = Get-FreshResult
    Open-Window
    if ($null -eq (Get-NewestHere)) { throw 'No backup arrived yet. Solve what the window says, and run the setup again.' }
    Register-DailyTask
    Write-Host "Done. Every day at $At, or as soon as the laptop is on again, the newest backup comes to $Folder."
}

function Register-DailyTask {
    $run = New-ScheduledTaskAction -Execute "$PSHOME\powershell.exe" -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" fetch -Folder "{1}"' -f (Join-Path $Folder 'DROMEX-Backups.ps1'), $Folder)
    $when = New-ScheduledTaskTrigger -Daily -At $At
    $how = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName $TaskName -Description 'Fetches the newest DROMEX backup from the server and warns when something is wrong.' -Action $run -Trigger $when -Settings $how -Force | Out-Null
}

# Between two tries. The tests do not wait.
$Pause = if ($env:DROMEX_NO_PAUSE -eq 'yes') { 0 } else { 60 }

if ($MyInvocation.InvocationName -eq '.') { return }
switch ($Action) {
    'setup' { Invoke-Setup }
    'fetch' { if ((Get-FreshResult) -gt 0) { Open-Window; exit 1 } }
    'look' { [void] (Get-FreshResult); Open-Window }
    'show' { Show-Result }
}
