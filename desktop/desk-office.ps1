# Builds real PowerPoint, Excel and Word files through Office's own automation, on screen, so the user
# watches them appear and can edit everything after: native text, tables and charts, no pictures of them.
# desk-office.js checks the request and sends a plan; desk-helper.js keeps this running. No API key.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

# PowerShell names ignore case, so these can't be $CHART or $LAYOUT: a local $chart would replace them.
$CHART_TYPES = @{ bar = 57; column = 51; line = 65; pie = 5; doughnut = -4120; area = 1 }
$LAYOUT_NUMBERS = @{ title = 1; content = 2; two = 4; only = 6 }
$AUTOMATION_NO_MACROS = 3
$CHART_WAIT_MS = 15000
# Office's own cloud fonts: Microsoft 365 fetches them by itself on any PC.
$DECK_FONTS = @{ display = 'Neue Haas Grotesk Text Pro'; text = 'Neue Haas Grotesk Text Pro' }
$THEMES = @{
    dark  = @{ back = '08070B'; text = 'F5F3F7'; soft = 'ABA6B6'; panel = '1A1A22'; line = '35313F'; dim = '716B80' }
    light = @{ back = 'FFFFFF'; text = '14141A'; soft = '5C5C69'; panel = 'F1F1F5'; line = 'D5D3DD'; dim = 'A3A0AE' }
}
. (Join-Path $PSScriptRoot 'desk-deck.ps1')

# Office wants colours as blue-green-red numbers.
function Get-Color([string]$hex) { [Convert]::ToInt32($hex.Substring(4, 2) + $hex.Substring(2, 2) + $hex.Substring(0, 2), 16) }

function Start-Office([string]$name) {
    try { $app = New-Object -ComObject "$name.Application" } catch { throw "Microsoft $name isn't installed on this PC." }
    $app.AutomationSecurity = $AUTOMATION_NO_MACROS              # files open without their macros
    $app
}

function Get-Grid($rows) {
    $rows = @($rows)
    $wide = ($rows | ForEach-Object { @($_.cells).Count } | Measure-Object -Maximum).Maximum
    $grid = New-Object 'object[,]' $rows.Count, $wide
    for ($r = 0; $r -lt $rows.Count; $r++) {
        $cells = @($rows[$r].cells)
        for ($c = 0; $c -lt $cells.Count; $c++) { $grid[$r, $c] = $cells[$c] }
    }
    , $grid
}

# --- PowerPoint ---
function Set-Theme($master, $theme, [string]$accent) {
    $colors = $master.Theme.ThemeColorScheme
    $map = @{ 1 = $theme.text; 2 = $theme.back; 3 = $theme.soft; 4 = $theme.panel; 5 = $accent; 6 = '6FD6C2'; 7 = 'F2B880'; 8 = 'E58FB1'; 9 = '8FB8F2'; 10 = 'C7D97A' }
    foreach ($k in $map.Keys) { $colors.Colors($k).RGB = (Get-Color $map[$k]) }
    $master.Theme.ThemeFontScheme.MajorFont(1).Name = $DECK_FONTS.display
    $master.Theme.ThemeFontScheme.MinorFont(1).Name = $DECK_FONTS.text
    $master.Background.Fill.Solid()
    $master.Background.Fill.ForeColor.RGB = (Get-Color $theme.back)
}

function Set-Place($shape, $x, $y, $w, $h) { $shape.Left = $x; $shape.Top = $y; $shape.Width = $w; $shape.Height = $h }

# A chart's data opens in Excel, which may still be starting: wait for its sheet.
function Open-ChartData($chartData) {
    $until = [DateTime]::Now.AddMilliseconds($CHART_WAIT_MS)
    do {
        try {
            $chartData.Activate()
            $book = $chartData.Workbook
            if ($book -and $book.Worksheets.Count) { return $book }
        } catch { $script:chartError = $_.Exception.Message }
        Start-Sleep -Milliseconds 200
    } while ([DateTime]::Now -lt $until)
    throw "Excel didn't open the chart's data. $script:chartError"
}

# Excel goes away with the chart's sheet. Anything still pointing into it then can crash it, so let go first.
function Close-ChartData($book, $parts) {
    foreach ($part in $parts) { if ($part) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($part) } }
    $book.Close()
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($book)
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}

# Does the chart itself hold these numbers? It keeps its own copy, made a moment after the sheet changes.
function Test-ChartData($c, $grid) {
    try {
        $columns = $grid.GetLength(1) - 1
        if ($c.SeriesCollection().Count -ne $columns) { return $false }
        for ($s = 1; $s -le $columns; $s++) {
            $values = @($c.SeriesCollection($s).Values)
            if ($values.Count -ne $grid.GetLength(0) - 1) { return $false }
            for ($r = 0; $r -lt $values.Count; $r++) {
                if ($null -eq $values[$r] -or [double]$values[$r] -ne [double]$grid[($r + 1), $s]) { return $false }
            }
        }
        $true
    } catch { $false }                                           # Office is busy: ask again
}

# Point the chart at its data and wait until it has it: closing the sheet before that leaves it empty.
function Set-ChartData($c, $sheet, $range, $grid) {
    $source = "='$($sheet.Name)'!$($range.Address())"
    $until = [DateTime]::Now.AddMilliseconds($CHART_WAIT_MS)
    do {
        $c.SetSourceData($source, 2)
        $c.Refresh()
        for ($i = 0; $i -lt 10; $i++) {
            if (Test-ChartData $c $grid) { return }
            Start-Sleep -Milliseconds 100
        }
    } while ([DateTime]::Now -lt $until)
    throw "The chart didn't take its numbers. Try again."
}

function Add-Chart($slide, $chart, $theme, $x, $y, $w, $h) {
    $shape = $slide.Shapes.AddChart2(-1, $CHART_TYPES["$($chart.kind)"], $x, $y, $w, $h, $true)
    $c = $shape.Chart
    $book = Open-ChartData $c.ChartData
    $grid = Get-Grid $chart.rows
    try {
        $sheet = $book.Worksheets.Item(1)
        [void]$sheet.Cells.ClearContents()
        $range = $sheet.Range($sheet.Cells.Item(1, 1), $sheet.Cells.Item($grid.GetLength(0), $grid.GetLength(1)))
        $range.Value2 = $grid
        Set-ChartData $c $sheet $range $grid
    } finally { Close-ChartData $book @($range, $sheet) }
    if (-not (Test-ChartData $c $grid)) { throw "The chart lost its numbers. Try again." }
    $c.HasTitle = $false
    $round = $chart.kind -eq 'pie' -or $chart.kind -eq 'doughnut'
    $c.HasLegend = $round -or $grid.GetLength(1) -gt 2
    if ($c.HasLegend) {
        $c.Legend.Position = -4107
        $c.Legend.Font.Size = 14
        $c.Legend.Font.Color = (Get-Color $theme.text)
    }
    if (-not $round) {
        foreach ($i in 1, 2) {
            $axis = $c.Axes($i)
            $axis.TickLabels.Font.Size = $(if ($w -gt 600) { 16 } else { 14 })
            $axis.Format.Line.ForeColor.RGB = (Get-Color $theme.line)
            $axis.TickLabels.Font.Color = (Get-Color $theme.soft)
        }
        if ($c.Axes(2).HasMajorGridlines) { $c.Axes(2).MajorGridlines.Format.Line.ForeColor.RGB = (Get-Color $theme.panel) }
        if ($chart.kind -eq 'bar' -or $chart.kind -eq 'column') { $c.ChartGroups(1).GapWidth = 60 }
        if ($chart.kind -eq 'bar') { $c.Axes(1).ReversePlotOrder = $true }      # first label on top, as given
    }
    if ($grid.GetLength(1) -eq 2) {
        $series = $c.SeriesCollection(1)
        $series.HasDataLabels = $true
        $labels = $series.DataLabels()
        $labels.Font.Size = $(if ($w -gt 600) { 16 } else { 14 })
        $labels.Font.Color = (Get-Color $(if ($round) { '14141A' } else { $theme.text }))
        if ($chart.kind -eq 'bar' -or $chart.kind -eq 'column') {          # the bars say their values: no scale needed
            $c.Axes(2).HasMajorGridlines = $false
            [void]$c.Axes(2).Delete()
        }
    }
    $shape.AlternativeText = "$($chart.kind) chart"
}

function Add-Table($slide, $rows, $theme, $x, $y, $w, $h) {
    $grid = Get-Grid $rows
    $high = [Math]::Min($h, 34 * $grid.GetLength(0))
    $shape = $slide.Shapes.AddTable($grid.GetLength(0), $grid.GetLength(1), $x, $y, $w, $high)
    for ($r = 1; $r -le $grid.GetLength(0); $r++) {
        for ($c = 1; $c -le $grid.GetLength(1); $c++) {
            $cell = $shape.Table.Cell($r, $c).Shape
            $cell.Fill.Solid()
            $cell.Fill.ForeColor.RGB = (Get-Color $(if ($r -eq 1) { $theme.panel } else { $theme.back }))
            $range = $cell.TextFrame.TextRange
            $range.Text = "$($grid[($r - 1), ($c - 1)])"
            $range.Font.Size = $(if ($grid.GetLength(0) -gt 8) { 12 } else { 15 })
            $range.Font.Bold = $(if ($r -eq 1) { -1 } else { 0 })
            $range.Font.Color.RGB = (Get-Color $theme.text)
            $cell.TextFrame.VerticalAnchor = 3
        }
    }
}

function Add-Picture($slide, [string]$file, $x, $y, $w, $h) {
    $pic = $slide.Shapes.AddPicture($file, 0, -1, $x, $y)
    $pic.LockAspectRatio = -1
    $pic.Width = $pic.Width * [Math]::Min($w / $pic.Width, $h / $pic.Height)
    $pic.Left = $x + ($w - $pic.Width) / 2
}

function Set-FirstSlide($slide, $s, $theme) {
    $title = $slide.Shapes.Title
    Set-Place $title 72 150 816 130
    $title.TextFrame.TextRange.Font.Size = 48
    $title.TextFrame.TextRange.ParagraphFormat.Alignment = 1
    $title.TextFrame.VerticalAnchor = 4
    $sub = $slide.Shapes.Placeholders.Item(2)
    if (-not $s.subtitle) { $sub.Delete(); return }
    Set-Place $sub 72 296 816 70
    $sub.TextFrame.TextRange.Text = "$($s.subtitle)"
    $sub.TextFrame.TextRange.Font.Size = 22
    $sub.TextFrame.TextRange.Font.Color.RGB = (Get-Color $theme.soft)
    $sub.TextFrame.TextRange.ParagraphFormat.Alignment = 1
}

function Set-Bullets($slide, $bullets, $wide) {
    $body = $slide.Shapes.Placeholders.Item(2)
    Set-Place $body 56 130 $wide 350
    $range = $body.TextFrame.TextRange
    $range.Text = $bullets -join "`r"
    $length = ($bullets | Measure-Object -Property Length -Sum).Sum * 848 / $wide
    $range.Font.Size = $(if ($length -gt 900) { 15 } elseif ($length -gt 520) { 18 } else { 21 })
    $range.ParagraphFormat.SpaceAfter = 8
    $body.TextFrame2.AutoSize = 2                                # shrink if it still doesn't fit
}

function New-Deck($a) {
    $app = Start-Office 'PowerPoint'
    $app.Visible = -1
    $deck = $app.Presentations.Add(-1)
    try { Write-Deck $deck $a } catch { $deck.Saved = -1; $deck.Close(); throw }
}

function Write-Deck($deck, $a) {
    $deck.PageSetup.SlideWidth = 960
    $deck.PageSetup.SlideHeight = 540
    $theme = $THEMES["$($a.theme)"].Clone()
    $theme.accent = $a.accent
    $master = $deck.SlideMaster
    Set-Theme $master $theme $a.accent
    $view = $deck.Windows.Item(1).View
    $n = 0
    foreach ($s in @($a.slides)) {
        $n++
        if ($s.layout) {
            $slide = Write-Design $deck $n $s $theme
            if ($s.notes) { $slide.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text = "$($s.notes)" }
            $view.GotoSlide($n)
            continue
        }
        $aside = [bool]($s.chart -or $s.table -or $s.image)
        $bullets = @($s.bullets | Where-Object { $_ })
        $layout = if ($n -eq 1 -and -not $aside -and -not $bullets.Count) { 'title' } elseif ($bullets.Count -and $aside) { 'two' } elseif ($bullets.Count) { 'content' } else { 'only' }
        $slide = $deck.Slides.AddSlide($n, $master.CustomLayouts.Item($LAYOUT_NUMBERS[$layout]))
        $view.GotoSlide($n)
        $title = $slide.Shapes.Title
        $title.TextFrame.TextRange.Text = "$($s.title)"
        if ($s.notes) { $slide.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text = "$($s.notes)" }
        if ($layout -eq 'title') { Set-FirstSlide $slide $s $theme; continue }
        Set-Place $title 56 34 848 72
        $title.TextFrame.TextRange.Font.Size = 32
        $title.TextFrame.VerticalAnchor = 3
        if ($layout -eq 'two') { $slide.Shapes.Placeholders.Item(3).Delete() }
        if ($bullets.Count) { Set-Bullets $slide $bullets $(if ($layout -eq 'two') { 370 } else { 848 }) }
        $x = if ($layout -eq 'two') { 446 } else { 56 }
        $w = 904 - $x
        if ($s.chart) { Add-Chart $slide $s.chart $theme $x 130 $w 350 }
        elseif ($s.table) { Add-Table $slide $s.table $theme $x 134 $w 350 }
        elseif ($s.image) { Add-Picture $slide "$($s.image)" $x 130 $w 350 }
    }
    $view.GotoSlide(1)
    $deck.SaveAs($a.path, 24)
    @{ path = $a.path; made = "$n slides" }
}

# --- Excel ---
function New-Workbook($a) {
    $app = Start-Office 'Excel'
    $app.Visible = $true
    $book = $app.Workbooks.Add(-4167)                            # one empty sheet
    try { Write-Workbook $book $a } catch { $book.Close($false); throw }
}

function Write-Workbook($book, $a) {
    $n = 0
    foreach ($s in @($a.sheets)) {
        $n++
        $sheet = if ($n -eq 1) { $book.Worksheets.Item(1) } else { $book.Worksheets.Add([Type]::Missing, $book.Worksheets.Item($book.Worksheets.Count)) }
        $sheet.Name = "$($s.name)"
        $grid = Get-Grid $s.rows
        $range = $sheet.Range($sheet.Cells.Item(1, 1), $sheet.Cells.Item($grid.GetLength(0), $grid.GetLength(1)))
        $range.Formula = $grid
        $range.Font.Name = 'Segoe UI'
        $table = $sheet.ListObjects.Add(1, $range, $null, 1)
        $table.TableStyle = 'TableStyleMedium2'
        [void]$range.Columns.AutoFit()
        if ($s.chart) {
            $shape = $sheet.Shapes.AddChart2(-1, $CHART_TYPES["$($s.chart)"], $range.Left + $range.Width + 24, 12, 520, 300)
            $shape.Chart.SetSourceData($range, 2)
        }
    }
    $book.Worksheets.Item(1).Activate()
    $book.SaveAs($a.path, 51)
    @{ path = $a.path; made = "$n sheet(s)" }
}

# --- Word. Its built-in styles go by number, so they are right in every language. ---
$STYLE_NUMBERS = @{ title = -63; heading = -2; subheading = -3; bullet = -49; text = -1 }
function New-Document($a) {
    $app = Start-Office 'Word'
    $app.Visible = $true
    $doc = $app.Documents.Add()
    try { Write-Document $doc $a } catch { $doc.Close(0); throw }
}

function Write-Document($doc, $a) {
    $doc.Styles.Item(-1).Font.Name = 'Segoe UI'
    $n = 0
    foreach ($b in @($a.blocks)) {
        $n++
        if ($n -gt 1) { $doc.Content.InsertParagraphAfter() }
        $range = $doc.Paragraphs.Item($doc.Paragraphs.Count).Range
        if ($b.kind -ne 'table') {
            $range.Text = "$($b.text)"
            $range.Style = $doc.Styles.Item($STYLE_NUMBERS["$($b.kind)"])
            continue
        }
        $range.Style = $doc.Styles.Item(-1)
        $grid = Get-Grid $b.rows
        $table = $doc.Tables.Add($range, $grid.GetLength(0), $grid.GetLength(1))
        $table.Borders.Enable = 1
        $table.Rows.Item(1).Range.Font.Bold = 1
        for ($r = 1; $r -le $grid.GetLength(0); $r++) {
            for ($c = 1; $c -le $grid.GetLength(1); $c++) { $table.Cell($r, $c).Range.Text = "$($grid[($r - 1), ($c - 1)])" }
        }
    }
    $doc.SaveAs2($a.path, 16)
    @{ path = $a.path; made = "$n parts" }
}

# --- a PDF of an Office file; the file itself is left alone ---
function Save-Pdf($a) {
    $app = Start-Office $a.app
    $all = switch ($a.app) { 'PowerPoint' { $app.Presentations } 'Excel' { $app.Workbooks } 'Word' { $app.Documents } }
    $file = $null
    foreach ($f in $all) { if ($f.FullName -eq $a.from) { $file = $f } }
    $mine = -not $file                                           # the user may have it open: then it stays open
    if ($mine) {
        $file = switch ($a.app) { 'PowerPoint' { $all.Open($a.from, -1, 0, 0) } 'Excel' { $all.Open($a.from, 0, $true) } 'Word' { $all.Open($a.from, $false, $true) } }
    }
    try {
        switch ($a.app) {
            'PowerPoint' { $file.SaveCopyAs($a.path, 32) }
            'Excel' { $file.ExportAsFixedFormat(0, $a.path) }
            'Word' { $file.ExportAsFixedFormat($a.path, 17) }
        }
    } finally {
        if ($mine) {
            switch ($a.app) { 'PowerPoint' { $file.Close() } 'Excel' { $file.Close($false) } 'Word' { $file.Close(0) } }
            if ($all.Count -eq 0) { $app.Quit() }
        }
    }
    @{ path = $a.path; made = 'a PDF' }
}

function Invoke-Request($a) {
    switch ($a.op) {
        'ping' { @{ ok = $true } }
        'slides' { New-Deck $a }
        'workbook' { New-Workbook $a }
        'document' { New-Document $a }
        'pdf' { Save-Pdf $a }
        default { throw "Unknown request $($a.op)." }
    }
}

. (Join-Path $PSScriptRoot 'desk-loop.ps1')
