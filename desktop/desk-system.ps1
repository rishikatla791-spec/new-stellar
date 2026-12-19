# The PC itself, without touching its windows: volume, brightness, Wi-Fi, Bluetooth, theme, battery,
# processes, whatever is playing, and the Windows file index. desk-quick.js keeps one copy running
# (through desk-helper.js) and talks to it in JSON lines over stdin and stdout, so each call takes
# milliseconds rather than a new PowerShell each time. Needs no administrator rights and no API keys.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime, System.Windows.Forms

$THEME_KEY = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
$WAIT_MS = 5000
$SAMPLE_MS = 250

# --- WinRT calls answer later: wait for them here ---
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Wait-WinRt($operation, [Type]$type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
    if (-not $task.Wait($WAIT_MS)) { throw 'Windows did not answer in time.' }
    $task.Result
}

# --- volume and the theme broadcast have no PowerShell command; built on first use ---
$nativeSource = @'
using System;
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IVxVolume {
    int a(); int b(); int c(); int d();
    int SetMasterVolumeLevelScalar(float level, Guid ctx);
    int e();
    int GetMasterVolumeLevelScalar(out float level);
    int f(); int g(); int h(); int i();
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, Guid ctx);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IVxDevice { int Activate(ref Guid id, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IVxDevices { int a(); int GetDefaultAudioEndpoint(int flow, int role, out IVxDevice device); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class VxDevices { }
public static class VxSystem {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, string l, uint f, uint t, out IntPtr r);
    static IVxVolume Open() {
        IVxDevice device; object o; var id = typeof(IVxVolume).GUID;
        Marshal.ThrowExceptionForHR(((IVxDevices)(new VxDevices())).GetDefaultAudioEndpoint(0, 1, out device));
        Marshal.ThrowExceptionForHR(device.Activate(ref id, 23, IntPtr.Zero, out o));
        return (IVxVolume)o;
    }
    public static int Volume { get { float v; Marshal.ThrowExceptionForHR(Open().GetMasterVolumeLevelScalar(out v)); return (int)Math.Round(v * 100); }
        set { Marshal.ThrowExceptionForHR(Open().SetMasterVolumeLevelScalar(value / 100f, Guid.Empty)); } }
    public static bool Mute { get { bool m; Marshal.ThrowExceptionForHR(Open().GetMute(out m)); return m; }
        set { Marshal.ThrowExceptionForHR(Open().SetMute(value, Guid.Empty)); } }
    [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
    public static void ScreenOff() { PostMessageW((IntPtr)0xffff, 0x112, (IntPtr)0xF170, (IntPtr)2); }
    public static void ThemeChanged() { IntPtr r; SendMessageTimeout((IntPtr)0xffff, 0x1A, IntPtr.Zero, "ImmersiveColorSet", 2, 1000, out r); }
}
'@
function Use-Native { if (-not ('VxSystem' -as [type])) { Add-Type -TypeDefinition $nativeSource } }

function Try-Value([scriptblock]$read) { try { & $read } catch { $null } }

# --- what each request does ---
function Get-Radios {
    $null = [Windows.Devices.Radios.Radio, Windows.System.Devices, ContentType = WindowsRuntime]
    @(Wait-WinRt ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]))
}
function Get-RadioState([string]$kind) {
    $radio = @(Get-Radios) | ForEach-Object { $_ } | Where-Object { "$($_.Kind)" -eq $kind } | Select-Object -First 1
    if ($radio) { "$($radio.State)".ToLower() } else { 'not present' }
}
function Set-Radio([string]$kind, [bool]$on) {
    $radio = @(Get-Radios) | ForEach-Object { $_ } | Where-Object { "$($_.Kind)" -eq $kind } | Select-Object -First 1
    if (-not $radio) { throw "This PC has no $kind radio." }
    $want = if ($on) { [Windows.Devices.Radios.RadioState]::On } else { [Windows.Devices.Radios.RadioState]::Off }
    if ($radio.State -ne $want) {
        $answer = Wait-WinRt ($radio.SetStateAsync($want)) ([Windows.Devices.Radios.RadioAccessStatus])
        if ("$answer" -ne 'Allowed') { throw "Windows did not allow changing $kind ($answer)." }
    }
    @{ state = (Get-RadioState $kind) }
}

# Each is looked up only when wanted: a few take a tenth of a second, most none.
function Get-Os { if (-not $script:osNow) { $script:osNow = Get-CimInstance Win32_OperatingSystem }; $script:osNow }
$FACTS = [ordered]@{
    computer = { $env:COMPUTERNAME }
    windows = { "$((Get-Os).Caption) $((Get-Os).Version)" }
    up_for = { "{0:N1} hours" -f ((Get-Date) - (Get-Os).LastBootUpTime).TotalHours }
    battery = {
        $power = [System.Windows.Forms.SystemInformation]::PowerStatus
        if ("$($power.BatteryChargeStatus)" -match 'NoSystemBattery') { 'none' } else {
            "$([int]($power.BatteryLifePercent * 100))%, $(if ("$($power.PowerLineStatus)" -eq 'Online') { 'plugged in' } else { 'on battery' })" } }
    volume = { Use-Native; "$([VxSystem]::Volume)%$(if ([VxSystem]::Mute) { ', muted' })" }
    brightness = { "$((Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness | Select-Object -First 1).CurrentBrightness)%" }
    internet = {
        $null = [Windows.Networking.Connectivity.NetworkInformation, Windows.Networking.Connectivity, ContentType = WindowsRuntime]
        $net = [Windows.Networking.Connectivity.NetworkInformation]::GetInternetConnectionProfile()
        if ($net) { "$($net.ProfileName) ($(if ($net.IsWlanConnectionProfile) { 'Wi-Fi' } else { 'wired or other' }))" } else { 'not connected' } }
    vpn = {
        $vpn = @([System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Where-Object {
            "$($_.OperationalStatus)" -eq 'Up' -and ("$($_.NetworkInterfaceType)" -eq 'Ppp' -or "$($_.Name) $($_.Description)" -match 'VPN|WireGuard|Tailscale|TAP-Windows|Wintun') } | ForEach-Object { $_.Name })
        if ($vpn.Count) { $vpn -join ', ' } else { 'none' } }
    wifi = { Get-RadioState 'WiFi' }
    bluetooth = { Get-RadioState 'Bluetooth' }
    theme = { if ((Get-ItemProperty $THEME_KEY).AppsUseLightTheme -eq 0) { 'dark' } else { 'light' } }
    memory = { "{0:N1} of {1:N1} GB free" -f ((Get-Os).FreePhysicalMemory / 1MB), ((Get-Os).TotalVisibleMemorySize / 1MB) }
    disks = { [IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and "$($_.DriveType)" -eq 'Fixed' } | ForEach-Object {
        "{0} {1:N0} of {2:N0} GB free" -f $_.Name, ($_.AvailableFreeSpace / 1GB), ($_.TotalSize / 1GB) } }
    displays = { [System.Windows.Forms.Screen]::AllScreens | ForEach-Object { "$($_.Bounds.Width)x$($_.Bounds.Height)$(if ($_.Primary) { ' (main)' })" } }
}
function Get-Info([string]$want) {
    $script:osNow = $null
    $all = [ordered]@{}
    foreach ($name in @($FACTS.Keys)) { if (-not $want -or $want -eq $name) { $all[$name] = Try-Value $FACTS[$name] } }
    $all
}

function Get-TopProcesses([string]$by, [int]$limit) {
    $cpu = @{}
    foreach ($p in Get-Process) { $cpu[$p.Id] = Try-Value { $p.TotalProcessorTime.TotalMilliseconds } }
    $watch = [Diagnostics.Stopwatch]::StartNew()
    Start-Sleep -Milliseconds $SAMPLE_MS
    $now = Get-Process
    $span = $watch.ElapsedMilliseconds * [Environment]::ProcessorCount
    $rows = $now | Where-Object { $_.Id -ne 0 } | Group-Object ProcessName | ForEach-Object {
        $used = 0.0; $memory = 0.0
        foreach ($p in $_.Group) {
            $memory += $p.WorkingSet64
            $t = Try-Value { $p.TotalProcessorTime.TotalMilliseconds }
            if ($null -ne $t -and $null -ne $cpu[$p.Id]) { $used += [Math]::Max(0, $t - $cpu[$p.Id]) }
        }
        [pscustomobject]@{ name = $_.Name; count = $_.Count; cpu = [Math]::Round(100 * $used / $span, 1); memory_mb = [int]($memory / 1MB) }
    }
    $key = if ($by -eq 'memory') { 'memory_mb' } else { 'cpu' }
    @{ processes = @($rows | Sort-Object $key -Descending | Select-Object -First $limit) }
}

function Get-MediaSessions {
    $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
    $manager = Wait-WinRt ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
    $current = $manager.GetCurrentSession()
    $all = @($manager.GetSessions() | ForEach-Object { $_ })
    if (-not $current) { return $all }
    # The one Windows' own media keys would control comes first.
    @($current) + @($all | Where-Object { $_.SourceAppUserModelId -ne $current.SourceAppUserModelId })
}
function Show-Media($session) {
    $media = Try-Value { Wait-WinRt ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]) }
    @{ app = $session.SourceAppUserModelId; state = "$($session.GetPlaybackInfo().PlaybackStatus)".ToLower()
       title = "$($media.Title)"; artist = "$($media.Artist)"; album = "$($media.AlbumTitle)" }
}
function Invoke-Media([string]$action, [string]$app) {
    $sessions = @(Get-MediaSessions)
    if ($app) { $sessions = @($sessions | Where-Object { $_.SourceAppUserModelId -like "*$([WildcardPattern]::Escape($app))*" }) }
    if ($action -eq 'status') { return @{ players = @($sessions | ForEach-Object { Show-Media $_ }) } }
    if (-not $sessions.Count) { throw "Nothing$(if ($app) { " from $app" }) is playing or paused right now. Open the player (or a track in it) first." }
    $s = $sessions[0]
    $operation = switch ($action) {
        'play' { $s.TryPlayAsync() } 'pause' { $s.TryPauseAsync() } 'toggle' { $s.TryTogglePlayPauseAsync() }
        'next' { $s.TrySkipNextAsync() } 'previous' { $s.TrySkipPreviousAsync() } default { throw "No media action $action." }
    }
    if (-not (Wait-WinRt $operation ([bool]))) { throw "The player refused to $action." }
    # The player needs a moment to say so.
    $expect = switch ($action) { 'play' { 'Playing' } 'pause' { 'Paused' } default { '' } }
    $until = [DateTime]::Now.AddMilliseconds($(if ($expect) { 2000 } else { 400 }))
    do { Start-Sleep -Milliseconds 60 } while ([DateTime]::Now -lt $until -and "$($s.GetPlaybackInfo().PlaybackStatus)" -ne $expect)
    @{ did = $action; now = (Show-Media $s) }
}

# The index Windows already keeps: names, dates and the text inside documents, in milliseconds.
function Search-Files($a) {
    $quote = { param($t) "$t" -replace "'", "''" }
    $where = @("SCOPE='file:$((& $quote $a.folder) -replace '\\', '/')'", "System.ItemType <> 'Directory'")
    foreach ($word in @("$($a.name)" -split '\s+' | Where-Object { $_ })) {
        $where += "System.FileName LIKE '%$((& $quote $word) -replace '([%_\[])', '[$1]')%'"
    }
    if ($a.content) {
        $words = "$($a.content)" -replace '["\*\(\)]', ' '
        if ($words.Trim()) { $where += "CONTAINS(System.Search.Contents, '`"$(& $quote $words.Trim())`"')" }
    }
    $types = @($a.types | Where-Object { $_ } | ForEach-Object { "System.FileExtension = '.$(& $quote $_)'" })
    if ($types.Count) { $where += "($($types -join ' OR '))" }
    if ($a.days -gt 0) { $where += "System.DateModified >= '$((Get-Date).ToUniversalTime().AddDays(-[double]$a.days).ToString('yyyy-MM-dd HH:mm:ss'))'" }
    $sql = "SELECT TOP $([int]$a.limit) System.ItemPathDisplay, System.Size, System.DateModified FROM SystemIndex WHERE $($where -join ' AND ') ORDER BY System.DateModified DESC"
    $db = New-Object -ComObject ADODB.Connection
    try {
        $db.Open("Provider=Search.CollatorDSO;Extended Properties='Application=Windows';")
        $rows = $db.Execute($sql)
        $files = New-Object System.Collections.ArrayList
        while (-not $rows.EOF) {
            $when = $rows.Fields.Item(2).Value
            [void]$files.Add(@{ path = "$($rows.Fields.Item(0).Value)"; size = [double]("0$($rows.Fields.Item(1).Value)")
                modified = $(if ($when -is [datetime]) { $when.ToString('s') } else { '' }) })
            $rows.MoveNext()
        }
        @{ files = @($files) }
    } finally { if ($db.State) { $db.Close() } }
}

function Invoke-Request($a) {
    switch ($a.op) {
        'ping' { @{ ok = $true } }
        'info' { Get-Info "$($a.want)" }
        'sleep' { @{ done = [System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false) } }
        'screen_off' { Use-Native; [VxSystem]::ScreenOff(); @{ done = $true } }
        'processes' { Get-TopProcesses "$($a.by)" ([int]$a.limit) }
        'volume' { Use-Native; if ($null -ne $a.level) { [VxSystem]::Volume = [Math]::Max(0, [Math]::Min(100, [int]$a.level)); if ([int]$a.level -gt 0) { [VxSystem]::Mute = $false } }
            @{ volume = [VxSystem]::Volume; muted = [VxSystem]::Mute } }
        'mute' { Use-Native; [VxSystem]::Mute = [bool]$a.on; @{ volume = [VxSystem]::Volume; muted = [VxSystem]::Mute } }
        'brightness' {
            $level = [Math]::Max(0, [Math]::Min(100, [int]$a.level))
            $screen = Try-Value { Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods | Select-Object -First 1 }
            if (-not $screen) { throw 'This display does not let Windows set its brightness.' }
            $null = Invoke-CimMethod -InputObject $screen -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]0; Brightness = [byte]$level }
            @{ brightness = $level } }
        'wifi' { Set-Radio 'WiFi' ([bool]$a.on) }
        'bluetooth' { Set-Radio 'Bluetooth' ([bool]$a.on) }
        'theme' {
            Use-Native
            $light = [int]("$($a.theme)" -eq 'light')
            Set-ItemProperty $THEME_KEY -Name AppsUseLightTheme -Value $light -Type DWord
            Set-ItemProperty $THEME_KEY -Name SystemUsesLightTheme -Value $light -Type DWord
            [VxSystem]::ThemeChanged()
            @{ theme = "$($a.theme)" } }
        'media' { Invoke-Media "$($a.action)" "$($a.app)" }
        'search' { Search-Files $a }
        default { throw "Unknown request $($a.op)." }
    }
}

. (Join-Path $PSScriptRoot 'desk-loop.ps1')
