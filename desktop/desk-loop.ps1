# The request loop of Vormir's PowerShell helpers: a JSON line in, the answer with the same id out.
# The script that loads this defines Invoke-Request.
[Console]::Out.WriteLine('{"ready":true}')
while ($null -ne ($line = [Console]::In.ReadLine())) {
    if (-not $line.Trim()) { continue }
    $id = 0
    try {
        $request = $line | ConvertFrom-Json
        $id = $request.id
        $reply = @{ id = $id; result = (Invoke-Request $request) }
    } catch {
        $e = $_.Exception
        while ($e.InnerException) { $e = $e.InnerException }
        $reply = @{ id = $id; error = ($e.Message -replace '[\r\n]+', ' ') }
    }
    [Console]::Out.WriteLine(($reply | ConvertTo-Json -Compress -Depth 6))
}
