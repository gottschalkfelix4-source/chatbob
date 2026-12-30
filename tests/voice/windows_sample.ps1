# Generate synthetic test input in memory. Do not select or open a sound device.
[CmdletBinding()]
param([string]$Voice = 'Microsoft Hedda Desktop')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$phrase = $reader.ReadToEnd().Trim()
$reader.Dispose()
if (-not $phrase -or $phrase.Length -gt 300) { throw 'Expected a short test sentence' }
$speaker = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$audio = [IO.MemoryStream]::new()
try {
    $speaker.SelectVoice($Voice)
    $speaker.SetOutputToWaveStream($audio)
    $speaker.Speak($phrase)
    $speaker.SetOutputToNull()
    [Console]::Write([Convert]::ToBase64String($audio.ToArray()))
} finally {
    $speaker.Dispose()
    $audio.Dispose()
}
