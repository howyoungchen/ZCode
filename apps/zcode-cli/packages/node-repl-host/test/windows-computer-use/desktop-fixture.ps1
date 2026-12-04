param([Parameter(Mandatory = $true)][string]$FixtureRoot)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ZCodeFixtureFocus {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, IntPtr pid);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint from, uint to, bool attach);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr window);
    public static bool Focus(IntPtr window) {
        var foreground = GetForegroundWindow();
        if (foreground == window) return true;
        var foreign = GetWindowThreadProcessId(foreground, IntPtr.Zero);
        var own = GetCurrentThreadId();
        var attached = foreign != 0 && foreign != own && AttachThreadInput(own, foreign, true);
        try {
            SetForegroundWindow(window);
            return GetForegroundWindow() == window;
        } finally {
            if (attached) AttachThreadInput(own, foreign, false);
        }
    }
}
'@

$title = 'ZCode Computer Use test ' + (Split-Path -Leaf $FixtureRoot)
$other = New-Object Windows.Forms.Form
$other.Text = "$title observer"
$other.StartPosition = 'Manual'
$other.Location = New-Object Drawing.Point(460, 80)
$other.ClientSize = New-Object Drawing.Size(290, 120)
$otherField = New-Object Windows.Forms.TextBox
$otherField.Text = 'observer unchanged'
$otherField.Location = New-Object Drawing.Point(12, 16)
$otherField.Width = 250
$otherField.add_TextChanged({ [IO.File]::WriteAllText((Join-Path $FixtureRoot 'observer'), $otherField.Text) })
$other.Controls.Add($otherField)

$target = New-Object Windows.Forms.Form
$target.Text = $title
$target.StartPosition = 'Manual'
$target.Location = New-Object Drawing.Point(90, 80)
$target.ClientSize = New-Object Drawing.Size(300, 120)
$answer = New-Object Windows.Forms.TextBox
$answer.AccessibleName = 'Answer'
$answer.Location = New-Object Drawing.Point(12, 16)
$answer.Width = 260
$answer.add_TextChanged({ [IO.File]::WriteAllText((Join-Path $FixtureRoot 'answer'), $answer.Text) })
$target.Controls.Add($answer)
$calculate = New-Object Windows.Forms.Button
$calculate.Text = 'Calculate 6 x 7'
$calculate.AccessibleName = 'Calculate 6 x 7'
$calculate.Location = New-Object Drawing.Point(12, 49)
$calculate.Width = 170
$calculate.add_Click({
  $answer.Text = (6 * 7).ToString()
  $answer.Focus() | Out-Null
  $answer.SelectionStart = $answer.TextLength
})
$target.Controls.Add($calculate)
$marker = Join-Path $FixtureRoot 'switch-focus'
$focusTarget = Join-Path $FixtureRoot 'focus-target'
$closeTarget = Join-Path $FixtureRoot 'close-target'
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 40
$timer.add_Tick({
  if (Test-Path -LiteralPath $closeTarget) {
    $target.Close()
  } elseif (Test-Path -LiteralPath $marker) {
    if ([ZCodeFixtureFocus]::Focus($other.Handle)) {
      Remove-Item -LiteralPath $marker
      [IO.File]::WriteAllText((Join-Path $FixtureRoot 'observer'), $otherField.Text)
    }
  } elseif (Test-Path -LiteralPath $focusTarget) {
    if ([ZCodeFixtureFocus]::Focus($target.Handle)) {
      $answer.Focus() | Out-Null
      $answer.SelectionStart = $answer.TextLength
      Remove-Item -LiteralPath $focusTarget
      [IO.File]::WriteAllText((Join-Path $FixtureRoot 'focused'), 'target')
    }
  }
})
$target.add_Shown({
  $answer.Focus() | Out-Null
  $timer.Start()
  $ready = @{ pid = $PID; window_id = $target.Handle.ToInt64(); title = $title } | ConvertTo-Json -Compress
  [IO.File]::WriteAllText((Join-Path $FixtureRoot 'ready.json'), $ready)
})
$other.Show()
[Windows.Forms.Application]::Run($target)
[IO.File]::WriteAllText((Join-Path $FixtureRoot 'target-closed'), 'closed')
