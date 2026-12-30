# Invoked by python -m tests.office_desktop. All assertions use isolated downloads.
param(
    [Parameter(Mandatory)][ValidateSet("Excel", "Word", "PowerPoint")][string]$App,
    [Parameter(Mandatory)][string]$Root
)
$ErrorActionPreference = 'Stop'
$folder = Get-Item -LiteralPath $Root
if ($folder.Name -ne 'downloads' -or $folder.Parent.Name -notlike 'chatbob-desktop-*') {
    throw 'Only the disposable test directory is supported.'
}
$processName = @{ Excel = 'EXCEL'; Word = 'WINWORD'; PowerPoint = 'POWERPNT' }[$App]
if (Get-Process -Name $processName -ErrorAction SilentlyContinue) {
    throw "$App is already running. A separate idle test session is required."
}

function Assert-OfficeOutput([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw $Message }
}

function Test-ChatbobWorkbook($Application, [string]$FileName, [int]$Expected) {
    $book = $null
    try {
        # No link updates, no writes, and no entry in the recent files list.
        $book = $Application.Workbooks.Open((Join-Path $Root $FileName), 0, $true)
        Assert-OfficeOutput ($book.ReadOnly -eq $true) 'Workbook did not open read-only.'
        $Application.CalculateFullRebuild()
        $plan = $book.Worksheets.Item("Planung")
        $report = $book.Worksheets.Item("Bericht")
        Assert-OfficeOutput ($plan.Range("D5").Value2 -eq $Expected) 'Total does not match.'
        Assert-OfficeOutput ($report.Range("B1").Value2 -eq $Expected) 'Sheet reference differs.'
        foreach ($ref in 'D2', 'D3', 'D4', 'D5') {
            Assert-OfficeOutput ($plan.Range($ref).HasFormula -eq $true) "Missing formula in $ref."
        }
        Assert-OfficeOutput ($report.Range("B1").HasFormula -eq $true) 'Missing report formula.'
        Assert-OfficeOutput ($plan.ChartObjects().Count -eq 1) 'Expected one chart.'
        if ($FileName -like 'Styled*') {
            Assert-OfficeOutput ($plan.Range("B3").Interior.Color -eq 0x862F50) 'Static fill missing.'
            $color = 0xDFEFD6
            Assert-OfficeOutput ($plan.Range("D2").DisplayFormat.Interior.Color -eq $color) 'First condition failed.'
            Assert-OfficeOutput (($plan.Range("D3").DisplayFormat.Interior.Color -eq $color) -eq ($Expected -eq 3360)) 'Threshold did not respond to price.'
            Assert-OfficeOutput ($plan.Range("D4").DisplayFormat.Interior.Color -ne $color) 'Unrelated cell highlighted.'
        }
        Write-Output "$FileName verified, total $Expected, formulas and chart present."
    } finally {
        if ($null -ne $book) { $book.Close($false) }
    }
}

function Test-ChatbobText($Application) {
    $doc = $null
    try {
        $doc = $Application.Documents.Open((Join-Path $Root 'Phrase.docx'), $false, $true, $false)
        Assert-OfficeOutput ($doc.ReadOnly -eq $true) 'Document did not open read-only.'
        $body = $doc.Paragraphs.Item(2).Range
        $selection = $doc.Range(($body.Start + 4), ($body.Start + 10))
        $prefix = $doc.Range($body.Start, ($body.Start + 3))
        Assert-OfficeOutput ($selection.Text -ceq 'Server') 'Word range changed.'
        Assert-OfficeOutput ($selection.Shading.BackgroundPatternColor -eq 0xF2F8ED) 'Selection fill differs.'
        Assert-OfficeOutput ($prefix.Shading.BackgroundPatternColor -ne 0xF2F8ED) 'Highlight exceeds selection.'
        Assert-OfficeOutput ($doc.InlineShapes.Count -eq 1 -and $doc.Tables.Count -eq 1) 'Missing figure or table.'
        Write-Output 'Phrase.docx verified, exact text span, picture and table present.'
    } finally {
        if ($null -ne $doc) { $doc.Close(0) }
    }
}

function Test-ChatbobSlides($Application) {
    $deck = $null
    try {
        $deck = $Application.Presentations.Open((Join-Path $Root 'Object.pptx'), -1, 0, 0)
        Assert-OfficeOutput ($deck.ReadOnly -eq -1 -and $deck.Slides.Count -eq 3) 'Expected three read-only slides.'
        foreach ($n in 1, 2, 3) {
            $slide = $deck.Slides.Item($n)
            $title = $slide.Shapes.Item(1)
            Assert-OfficeOutput ($title.TextFrame.HasText -eq -1) 'Missing editable title.'
            $green = $title.Fill.Visible -eq -1 -and $title.Fill.ForeColor.RGB -eq 0x405414
            Assert-OfficeOutput ($green -eq ($n -eq 3)) 'Slide title color differs.'
            $notes = $slide.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text
            Assert-OfficeOutput ($notes.Trim() -eq "Notiz $n") 'Notes changed.'
        }
        Write-Output 'Object.pptx verified, color on slide three only, editable text and notes present.'
    } finally {
        if ($null -ne $deck) { $deck.Close() }
    }
}

$application = $null
$started = $false
$security = $null
function Get-OfficeDocumentCount {
    switch ($App) {
        'Excel' { return $application.Workbooks.Count }
        'Word' { return $application.Documents.Count }
        'PowerPoint' { return $application.Presentations.Count }
    }
}
try {
    $application = New-Object -ComObject ($App + '.Application')
    if ((Get-OfficeDocumentCount) -ne 0 -or $application.Visible) {
        throw 'An interactive application was detected. No file was opened.'
    }
    $started = $true
    $security = $application.AutomationSecurity
    $application.AutomationSecurity = 3
    Write-Output "$App $($application.Version), isolated read-only check."
    switch ($App) {
        'Excel' {
            Test-ChatbobWorkbook $application 'calc1.xlsx' 3300
            Test-ChatbobWorkbook $application 'calc2.xlsx' 3360
            Test-ChatbobWorkbook $application 'calc3.xlsx' 3525
            Test-ChatbobWorkbook $application 'Styled1.xlsx' 3300
            Test-ChatbobWorkbook $application 'Styled2.xlsx' 3360
        }
        'Word' { Test-ChatbobText $application }
        'PowerPoint' { Test-ChatbobSlides $application }
    }
} finally {
    if ($started) {
        if ($null -ne $security) { $application.AutomationSecurity = $security }
        if ((Get-OfficeDocumentCount) -eq 0 -and -not $application.Visible) { $application.Quit() }
    }
    if ($null -ne $application) {
        [void][Runtime.InteropServices.Marshal]::ReleaseComObject($application)
    }
}
