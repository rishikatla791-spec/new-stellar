# The designed slide layouts of desktop_office (loaded by desk-office.ps1). One idea a slide, large type,
# lots of ground. Everything stays native: text, lines and charts can all be edited afterwards.
# A slide is 960 x 540 points. A picture used on several slides glides between them (Morph).

$MORPH = 3954
$MARGIN = 64
$WIDE = 832                                                      # a slide less its two margins
$FONT_FOR = @{ display = '+mj-lt'; text = '+mn-lt' }                # the deck's own heading and text fonts

# Positions are typed: PowerShell reads a bare -96 in a call as text.
function Add-Text($slide, [string]$text, [double]$x, [double]$y, [double]$w, [double]$h, [double]$size, [string]$color, [string]$face = 'text', [string]$align = 'left', [string]$anchor = 'top') {
    $shape = $slide.Shapes.AddTextbox(1, $x, $y, $w, $h)
    Set-Type $shape $text $x $y $w $h $size $color $face $align $anchor
    $shape
}

# Sets a box's words exactly: no inner margins, so edges line up with the pictures and lines.
function Set-Type($shape, [string]$text, [double]$x, [double]$y, [double]$w, [double]$h, [double]$size, [string]$color, [string]$face, [string]$align, [string]$anchor) {
    $frame = $shape.TextFrame2
    $frame.AutoSize = 0
    $frame.WordWrap = -1
    $frame.MarginLeft = 0; $frame.MarginRight = 0; $frame.MarginTop = 0; $frame.MarginBottom = 0
    $frame.VerticalAnchor = [int]@{ top = 1; middle = 3; bottom = 4 }[$anchor]
    $shape.Left = [single]$x; $shape.Top = [single]$y; $shape.Width = [single]$w; $shape.Height = [single]$h
    $range = $frame.TextRange
    $range.Text = $text
    $range.Font.Name = $FONT_FOR[$face]
    $range.Font.Size = [single]$size
    $range.Font.Bold = [int]$(if ($face -eq 'display') { -1 } else { 0 })
    $range.Font.Fill.ForeColor.RGB = [int](Get-Color $color)
    $range.Font.Spacing = [single]$(if ($size -ge 80) { -4.5 } elseif ($size -ge 40) { -1.8 } elseif ($size -ge 22) { -0.5 } else { 0 })
    $range.ParagraphFormat.Alignment = [int]@{ left = 1; center = 2; right = 3 }[$align]
    $range.ParagraphFormat.SpaceBefore = 0
    $range.ParagraphFormat.SpaceAfter = 0
    $range.ParagraphFormat.SpaceWithin = [single]$(if ($size -ge 80) { 0.86 } elseif ($size -ge 36) { 0.94 } else { 1.12 })
}

# The slide's real title, so the outline and screen readers have it.
function Set-Title($slide, [string]$text, [double]$x, [double]$y, [double]$w, [double]$h, [double]$size, [string]$color, [string]$align = 'left', [string]$anchor = 'top') {
    Set-Type $slide.Shapes.Title $text $x $y $w $h $size $color 'display' $align $anchor
}

# A picture whole inside a box, or past the slide's edge when the box is.
function Add-Art($slide, [string]$file, [string]$alt, [double]$x, [double]$y, [double]$w, [double]$h) {
    $pic = $slide.Shapes.AddPicture($file, 0, -1, $x, $y)
    $pic.LockAspectRatio = -1
    $pic.Width = [single]($pic.Width * [Math]::Min($w / $pic.Width, $h / $pic.Height))
    $pic.Left = [single]($x + ($w - $pic.Width) / 2)
    $pic.Top = [single]($y + ($h - $pic.Height) / 2)
    $pic.Name = '!!' + [IO.Path]::GetFileNameWithoutExtension($file)      # the same name on two slides: Morph joins them
    $pic.AlternativeText = $alt
    $pic.ZOrder(1)                                                # behind the words
    $pic
}

function Add-Rule($slide, [double]$x1, [double]$y1, [double]$x2, [double]$y2, [string]$color, [double]$weight = 0.75) {
    $line = $slide.Shapes.AddLine($x1, $y1, $x2, $y2)
    $line.Line.ForeColor.RGB = [int](Get-Color $color)
    $line.Line.Weight = [single]$weight
    $line.AlternativeText = ''
    $line
}

function Add-Dot($slide, [double]$x, [double]$y, [double]$r, [string]$color) {
    $dot = $slide.Shapes.AddShape(9, $x - $r, $y - $r, 2 * $r, 2 * $r)
    $dot.Fill.ForeColor.RGB = [int](Get-Color $color)
    $dot.Line.Visible = 0
}

function Write-Cover($slide, $s, $t) {
    if ($s.image) { [void](Add-Art $slide $s.image $s.alt 372 -96 732 732) }
    $size = $(if ($s.title.Length -le 10) { 124 } elseif ($s.title.Length -le 22) { 84 } else { 60 })
    Set-Title $slide $s.title 60 190 $(if ($s.image) { 560 } else { 840 }) 190 $size $t.text 'left' 'bottom'
    if ($s.subtitle) { [void](Add-Text $slide $s.subtitle $MARGIN 404 380 80 24 $t.soft) }
}

function Write-Statement($slide, $s, $t) {
    if ($s.image) { [void](Add-Art $slide $s.image $s.alt 26 14 168 168) }
    $size = $(if ($s.title.Length -le 90) { 60 } elseif ($s.title.Length -le 120) { 50 } else { 40 })
    Set-Title $slide $s.title $MARGIN 178 $WIDE 250 $size $t.text 'left' 'top'
    if ($s.text) { [void](Add-Text $slide $s.text $MARGIN 458 620 44 18 $t.soft) }
}

# Which row each label takes, 1 nearest the line. A label ends at its moment, and the later ones stand further out,
# so none cross. One too close to the left edge starts at its moment instead, further out than all the others.
function Get-Rows($labels) {
    $order = @($labels | Where-Object { -not $_.flip }) + @($labels | Where-Object { $_.flip } | Sort-Object x -Descending)
    $row = 0
    foreach ($l in $order) { $row++; $l.row = $row }
}

# Moments on a line drawn to scale.
function Add-Timeline($slide, $moments, $t, $y) {
    $end = [double](@($moments | ForEach-Object { $_.at }) | Measure-Object -Maximum).Maximum
    $scale = $WIDE / [Math]::Max($end, 0.001)
    $first = $MARGIN + $scale * [double]$moments[0].at
    [void](Add-Rule $slide $MARGIN $y ($MARGIN + $WIDE) $y $t.line 1.25)
    [void](Add-Rule $slide $first $y ($MARGIN + $WIDE) $y $t.accent 2.5)
    $labels = for ($i = 0; $i -lt $moments.Count; $i++) {
        $x = $MARGIN + $scale * [double]$moments[$i].at
        $wide = 8 * "$($moments[$i].name)  $($moments[$i].at) s".Length
        [pscustomobject]@{ name = $moments[$i].name; at = $moments[$i].at; side = $i % 2; x = $x; flip = ($x - $wide -lt 24); row = 0 }
    }
    foreach ($side in 0, 1) { Get-Rows @($labels | Where-Object { $_.side -eq $side }) }
    foreach ($m in $labels) {
        $side = $m.side
        $x = $m.x
        $far = 8 + 27 * $m.row
        $top = $(if ($side) { $y + $far - 10 } else { $y - $far - 10 })
        [void](Add-Rule $slide $x $y $x $(if ($side) { $top + 18 } else { $top + 2 }) $t.line 0.75)
        Add-Dot $slide $x $y 4 $t.accent
        $box = Add-Text $slide "$($m.name)  $($m.at) s" $(if ($m.flip) { $x + 8 } else { $x - 308 }) $top 300 20 15 $t.text 'text' $(if ($m.flip) { 'left' } else { 'right' })
        $time = $box.TextFrame2.TextRange.Characters($m.name.Length + 1, $box.TextFrame2.TextRange.Length - $m.name.Length)
        $time.Font.Fill.ForeColor.RGB = [int](Get-Color $t.soft)
    }
}

function Write-Number($slide, $s, $t) {
    $big = Add-Text $slide $s.number 54 34 560 200 208 $t.accent 'display' 'left' 'middle'
    $right = $big.TextFrame2.TextRange.BoundLeft + $big.TextFrame2.TextRange.BoundWidth + 6
    Set-Title $slide $s.title $right 84 (896 - $right) 112 $(if ($right -gt 450) { 26 } else { 34 }) $t.text 'left' 'bottom'
    if ($s.moments) { Add-Timeline $slide @($s.moments) $t 372 }
    elseif ($s.text) { [void](Add-Text $slide $s.text $MARGIN 300 620 160 24 $t.soft) }
}

function Write-Steps($slide, $s, $t) {
    if ($s.image) { [void](Add-Art $slide $s.image $s.alt 640 -206 440 440) }
    Set-Title $slide $s.title $MARGIN 52 590 100 46 $t.text
    $items = @($s.items)
    $high = 304 / $items.Count
    for ($i = 0; $i -lt $items.Count; $i++) {
        $y = 190 + $high * $i
        [void](Add-Rule $slide $MARGIN $y 896 $y $t.line)
        [void](Add-Text $slide $items[$i].name $MARGIN $y 290 $high 34 $(if ($i) { $t.text } else { $t.accent }) 'display' 'left' 'middle')
        [void](Add-Text $slide $items[$i].text 372 $y 524 $high 19 $t.soft 'text' 'left' 'middle')
    }
}

function Write-Gallery($slide, $s, $t) {
    Set-Title $slide $s.title $MARGIN 52 $WIDE 100 46 $t.text
    $items = @($s.items)
    $cell = $WIDE / $items.Count
    $longest = ($items | ForEach-Object { $_.name.Length } | Measure-Object -Maximum).Maximum
    $nameSize = $(if ($items.Count -gt 5 -and $longest -gt 9) { 19 } else { 22 })
    $side = [Math]::Min($cell, 250) * $(if ($s.bleed) { 1.24 } else { 0.86 })
    for ($i = 0; $i -lt $items.Count; $i++) {
        $mid = $MARGIN + $cell * ($i + 0.5)
        if ($items[$i].image) { [void](Add-Art $slide $items[$i].image $items[$i].name ($mid - $side / 2) (264 - $side / 2) $side $side) }
        [void](Add-Text $slide $items[$i].name ($mid - $cell / 2) 376 $cell 28 $nameSize $t.text 'display' 'center')
        [void](Add-Text $slide $items[$i].text ($mid - $cell / 2 + 6) 408 ($cell - 12) 60 15 $t.soft 'text' 'center')
    }
}

function Write-Points($slide, $s, $t) {
    if ($s.image) { [void](Add-Art $slide $s.image $s.alt -120 196 480 480) }
    Set-Title $slide $s.title $MARGIN 52 380 200 46 $t.text
    $items = @($s.items)
    $high = 436 / $items.Count
    for ($i = 0; $i -lt $items.Count; $i++) {
        $y = 56 + $high * $i
        if ($i) { [void](Add-Rule $slide 500 ($y - 7) 896 ($y - 7) $t.line) }
        [void](Add-Text $slide $items[$i].name 500 $y 396 30 24 $t.text 'display')
        [void](Add-Text $slide $items[$i].text 500 ($y + 33) 396 ($high - 46) 17 $t.soft)
    }
}

# A wall of words: the ones that count are lit, the rest wait in the dark.
function Write-Words($slide, $s, $t) {
    Set-Title $slide $s.title $MARGIN 52 $WIDE 40 24 $t.soft
    $items = @($s.items)
    $gap = '   '
    $all = ($items | ForEach-Object { $_.name -replace ' ', [string][char]0xA0 }) -join $gap
    $box = Add-Text $slide $all $MARGIN 112 $WIDE 330 $(if ($all.Length -gt 130) { 44 } else { 54 }) $t.dim 'display'
    $box.TextFrame2.TextRange.ParagraphFormat.SpaceWithin = 1.12
    $at = 1
    foreach ($w in $items) {
        if ($w.lit) { $box.TextFrame2.TextRange.Characters($at, $w.name.Length).Font.Fill.ForeColor.RGB = [int](Get-Color $t.text) }
        $at += $w.name.Length + $gap.Length
    }
    if ($s.text) { [void](Add-Text $slide $s.text $MARGIN 462 $WIDE 40 17 $t.soft) }
}

function Write-Flow($slide, $s, $t) {
    if ($s.image) { [void](Add-Art $slide $s.image $s.alt 640 -206 440 440) }
    Set-Title $slide $s.title $MARGIN 52 590 110 46 $t.text
    $items = @($s.items)
    $cell = $WIDE / $items.Count
    [void](Add-Rule $slide ($MARGIN + 5) 306 ($MARGIN + $cell * ($items.Count - 1) + 5) 306 $t.line 1.25)
    for ($i = 0; $i -lt $items.Count; $i++) {
        $x = $MARGIN + $cell * $i
        Add-Dot $slide ($x + 5) 306 5 $(if ($i -eq $s.lit) { $t.accent } else { $t.text })
        [void](Add-Text $slide $items[$i].name $x 330 ($cell - 14) 30 23 $t.text 'display')
        [void](Add-Text $slide $items[$i].text $x 366 ($cell - 18) 110 16 $t.soft)
    }
}

# The pictures stand in a ring around the last words.
function Write-Close($slide, $s, $t) {
    $images = @($s.images)
    for ($i = 0; $i -lt $images.Count; $i++) {
        $a = 2 * [Math]::PI * ($i + 0.5) / $images.Count - [Math]::PI / 2
        $side = 250
        [void](Add-Art $slide $images[$i] '' (480 + 356 * [Math]::Cos($a) - $side / 2) (270 + 186 * [Math]::Sin($a) - $side / 2) $side $side)
    }
    Set-Title $slide $s.title 180 196 600 112 $(if ($s.title.Length -le 14) { 92 } else { 60 }) $t.text 'center' 'middle'
    if ($s.text) { [void](Add-Text $slide $s.text 230 318 500 60 22 $t.soft 'text' 'center') }
}

function Write-Graph($slide, $s, $t) {
    Set-Title $slide $s.title $MARGIN 52 $WIDE 60 46 $t.text
    Add-Chart $slide $s.chart $t $MARGIN 140 $WIDE $(if ($s.text) { 306 } else { 350 })
    if ($s.text) { [void](Add-Text $slide $s.text $MARGIN 462 $WIDE 40 17 $t.soft) }
}

$DESIGNS = @{
    cover = 'Write-Cover'; statement = 'Write-Statement'; number = 'Write-Number'; steps = 'Write-Steps'; gallery = 'Write-Gallery'
    points = 'Write-Points'; words = 'Write-Words'; flow = 'Write-Flow'; close = 'Write-Close'; graph = 'Write-Graph'
}

function Write-Design($deck, $n, $s, $theme) {
    $slide = $deck.Slides.AddSlide($n, $deck.SlideMaster.CustomLayouts.Item(6))          # title only
    & $DESIGNS["$($s.layout)"] $slide $s $theme
    $slide.SlideShowTransition.EntryEffect = $MORPH
    $slide.SlideShowTransition.Duration = [single]1.4
    $slide
}
