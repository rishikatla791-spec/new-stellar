# Starts the Desktops helper (desk-native.cs): compiled once per version of that
# file, kept in %TEMP% by its hash, then run. connectors.js starts this with
#   powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File desk-helper.ps1
# and talks to it in JSON lines over stdin and stdout.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

$source = Join-Path $PSScriptRoot 'desk-native.cs'
$hash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.Substring(0, 16)
$dll = Join-Path $env:TEMP "vormir-desk-$hash.dll"
$refs = @('UIAutomationClient', 'UIAutomationTypes', 'WindowsBase', 'System.Drawing', 'System.Windows.Forms', 'System.Web.Extensions')

try {
    if (-not (Test-Path -LiteralPath $dll)) {
        # Compile to a name of our own, then move it into place: two copies of Vormir may start at once.
        $tmp = Join-Path $env:TEMP ("vormir-desk-" + [guid]::NewGuid().ToString('N') + ".dll")
        Add-Type -TypeDefinition ([IO.File]::ReadAllText($source)) -ReferencedAssemblies $refs -OutputAssembly $tmp -OutputType Library
        try { Move-Item -LiteralPath $tmp -Destination $dll -ErrorAction Stop } catch { $dll = $tmp }
    }
    Add-Type -LiteralPath $dll
} catch {
    $msg = ($_.Exception.Message -replace '[\r\n]+', ' ')
    [Console]::Out.WriteLine((@{ ready = $false; error = "The Desktops helper could not be built: $msg" } | ConvertTo-Json -Compress))
    exit 1
}
[VxDesk]::Run()
