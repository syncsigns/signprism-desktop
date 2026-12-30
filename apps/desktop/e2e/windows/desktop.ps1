# Drives the Windows desktop for the e2e run (e2e/windows-real.spec.ts) and the installed app's check
# (scripts/windows/installed.mts): real keys sent through the system, the window in front, a window's text, the
# clipboard, Notepad and a second app, and pictures of the screen. Each call does one step and prints one line of JSON.
# It uses the real keyboard and clipboard, so it runs only on GitHub's Windows machine, which is thrown away after
# each run. Anywhere else it refuses before doing anything.
param(
  [Parameter(Position = 0, Mandatory = $true)][string]$Do,
  [Parameter(Position = 1)][string]$A = "",
  [Parameter(Position = 2)][string]$B = ""
)
$ErrorActionPreference = "Stop"

if ($env:GITHUB_ACTIONS -ne "true" -or $env:RUNNER_ENVIRONMENT -ne "github-hosted" -or [Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
  [Console]::Error.WriteLine("desktop.ps1 uses the real keyboard and clipboard, so it runs only on GitHub's throwaway Windows machine. Nothing was done.")
  exit 2
}

# Desk.cs, compiled once per version of it and kept in the machine's temp folder.
$source = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot "Desk.cs")
$sha = [Security.Cryptography.SHA256]::Create()
$hash = -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($source))[0..5] | ForEach-Object { $_.ToString("x2") })
$dll = Join-Path ([IO.Path]::GetTempPath()) "signtype-desk-$hash.dll"
if (-not (Test-Path -LiteralPath $dll)) {
  Add-Type -TypeDefinition $source -ReferencedAssemblies System.Drawing, System.Windows.Forms -OutputAssembly $dll -OutputType Library
}
if (-not ("SigntypeDesk" -as [type])) { Add-Type -LiteralPath $dll }
[SigntypeDesk]::DpiAware() | Out-Null

# The Notepads this run's steps started, by process id: the only processes hold-at-paste may touch.
$startedNotepads = Join-Path ([IO.Path]::GetTempPath()) "signtype-desk-notepads.txt"

function Say($o) { [Console]::Out.WriteLine((ConvertTo-Json -InputObject $o -Compress -Depth 5)) }

function Win([long]$h) {
  $r = [SigntypeDesk]::RectOf($h)
  $owner = [SigntypeDesk]::PidOf($h)
  [ordered]@{
    hwnd = $h; pid = $owner; name = [SigntypeDesk]::ProcessName($owner); title = [SigntypeDesk]::TitleOf($h)
    class = [SigntypeDesk]::ClassOf($h); x = $r.Left; y = $r.Top; width = $r.Right - $r.Left; height = $r.Bottom - $r.Top
  }
}

function WindowsOfClass([string]$class) {
  @([SigntypeDesk]::WindowsOf(0) | Where-Object { [SigntypeDesk]::ClassOf($_) -eq $class })
}

switch ($Do) {
  "front" { Say (Win ([SigntypeDesk]::Front())) }
  "keyboard" {
    $f = [SigntypeDesk]::KeyboardFocus()
    Say ([ordered]@{
      front = (Win ([SigntypeDesk]::Front())); focus = $f[0]; focusClass = [SigntypeDesk]::ClassOf($f[0])
      focusPid = [SigntypeDesk]::PidOf($f[0]); active = $f[1]
    })
  }
  "focus" {
    $how = [SigntypeDesk]::Focus([long]$A)
    Say ([ordered]@{ how = $how; front = (Win ([SigntypeDesk]::Front())) })
  }
  "key" { [SigntypeDesk]::Key($A, $B -eq "up"); Say @{ ok = $true } }
  "tap" { [SigntypeDesk]::Tap($A); Say @{ ok = $true } }
  "chord" { [SigntypeDesk]::Chord($A, $B); Say @{ ok = $true } }
  "hold" { [SigntypeDesk]::Hold($A, [int]$B); Say @{ ok = $true } }
  "type" { [SigntypeDesk]::TypeText($A); Say @{ ok = $true } }
  "click" { [SigntypeDesk]::Click([int]$A, [int]$B); Say @{ ok = $true } }
  "text" {
    $edit = [SigntypeDesk]::EditIn([long]$A)
    if ($edit -eq 0) { $edit = [long]$A }
    Say ([ordered]@{ text = [SigntypeDesk]::TextOf($edit); class = [SigntypeDesk]::ClassOf($edit) })
  }
  "windows" { Say @([SigntypeDesk]::WindowsOf([uint32]$A) | ForEach-Object { Win $_ }) }
  "below" {
    # The visible windows under window $A in the z-order, nearest first (at most 12), each with its extended style.
    Say @([SigntypeDesk]::Below([long]$A, 12) | ForEach-Object {
      $x = [SigntypeDesk]::ExStyle($_)
      $w = Win $_
      $w.topmost = ($x -band 0x8) -ne 0; $w.tool = ($x -band 0x80) -ne 0; $w.noActivate = ($x -band 0x8000000) -ne 0
      $w.cloaked = [SigntypeDesk]::Cloaked($_)
      $w
    })
  }
  "shot" { Say @{ size = [SigntypeDesk]::Shot($A) } }
  "clip-set" { Set-Clipboard -Value $A; Say @{ ok = $true } }
  "clip-formats" { Say @([SigntypeDesk]::ClipboardFormats()) }
  "clip-get" { Say @{ text = "$(Get-Clipboard -Raw)" } }
  "notepad" {
    # A new Notepad window: found by its class, since Windows' newer Notepad starts through another process.
    $before = WindowsOfClass "Notepad"
    Start-Process notepad.exe | Out-Null
    $found = $null
    for ($i = 0; $i -lt 150 -and -not $found; $i++) {
      Start-Sleep -Milliseconds 100
      $found = WindowsOfClass "Notepad" | Where-Object { $before -notcontains $_ } | Select-Object -First 1
    }
    if (-not $found) { throw "Notepad did not open a window within 15 seconds" }
    Add-Content -LiteralPath $startedNotepads -Value ([SigntypeDesk]::PidOf($found))
    Start-Sleep -Milliseconds 500
    Say (Win $found)
  }
  "other" {
    # Another app: a small window with a text box, in a process of its own.
    $form = 'Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form; $f.Text = "Another app"; $f.Width = 520; $f.Height = 320; $f.StartPosition = "CenterScreen"; $t = New-Object Windows.Forms.TextBox; $t.Multiline = $true; $t.Dock = "Fill"; $f.Controls.Add($t); $f.Add_Shown({ $f.Activate() }); [Windows.Forms.Application]::Run($f)'
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($form))
    $p = Start-Process powershell.exe -ArgumentList "-NoProfile -WindowStyle Hidden -EncodedCommand $encoded" -PassThru
    $found = $null
    for ($i = 0; $i -lt 200 -and -not $found; $i++) {
      Start-Sleep -Milliseconds 100
      $found = @([SigntypeDesk]::WindowsOf([uint32]$p.Id)) | Where-Object { [SigntypeDesk]::TitleOf($_) -eq "Another app" } | Select-Object -First 1
    }
    if (-not $found) { throw "the other app did not open a window within 20 seconds" }
    Say (Win $found)
  }
  "hold-at-paste" {
    # A Notepad these steps started (by its window, $A) held still, as a slow app is: from the next change of the
    # clipboard (the app writes the English, right before its keys) until 1.5 s after the paste's keys, never past
    # 4.5 s (Windows calls a window that has not taken its messages for 5 s not answering). "$B" is created once it is
    # watching. Says what happened, with times (SigntypeDesk.HoldAtPaste).
    $window = [long]$A
    $held = [SigntypeDesk]::PidOf($window)
    $ours = (Test-Path -LiteralPath $startedNotepads) -and (@(Get-Content -LiteralPath $startedNotepads) -contains "$held")
    if (-not $ours -or [SigntypeDesk]::ProcessName($held) -ne "notepad") { throw "hold-at-paste is only for a Notepad these steps started" }
    Say ([SigntypeDesk]::HoldAtPaste($window, $B))
  }
  "busy" {
    # The test's own app that is slow to take the paste (SigntypeBusy in Desk.cs): a window with a text box, in a
    # process of its own, writing what it gets to the log $A.
    $script = "Add-Type -AssemblyName System.Windows.Forms; Add-Type -LiteralPath '$dll'; [SigntypeBusy]::Run('$A')"
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
    $p = Start-Process powershell.exe -ArgumentList "-NoProfile -STA -WindowStyle Hidden -EncodedCommand $encoded" -PassThru
    $found = $null
    for ($i = 0; $i -lt 200 -and -not $found; $i++) {
      Start-Sleep -Milliseconds 100
      $found = @([SigntypeDesk]::WindowsOf([uint32]$p.Id)) | Where-Object { [SigntypeDesk]::TitleOf($_) -eq "Busy app" } | Select-Object -First 1
    }
    if (-not $found) { throw "the busy app did not open a window within 20 seconds" }
    Say (Win $found)
  }
  "close" { Stop-Process -Id ([int]$A) -Force -ErrorAction SilentlyContinue; Say @{ ok = $true } }
  "dialogs" {
    # The visible top-level windows whose title holds $A (an installer's pages, its message boxes), found by window
    # handle as the other steps find windows, with their text and buttons read from the windows inside them.
    $out = @()
    foreach ($h in @([SigntypeDesk]::WindowsOf(0))) {
      $title = [SigntypeDesk]::TitleOf($h)
      if (-not $title.Contains($A)) { continue }
      $texts = @(); $buttons = @()
      foreach ($c in @([SigntypeDesk]::ChildrenOf($h))) {
        $class = [SigntypeDesk]::ClassOf($c)
        $text = [SigntypeDesk]::TextOf($c)
        if ($class -eq "Button") { $buttons += [ordered]@{ hwnd = $c; name = $text.Replace("&", ""); enabled = [SigntypeDesk]::Enabled($c) } }
        elseif ($class -eq "Static" -and $text) { $texts += $text }
      }
      $owner = [SigntypeDesk]::PidOf($h)
      $out += [ordered]@{ hwnd = $h; pid = $owner; name = [SigntypeDesk]::ProcessName($owner); title = $title; class = [SigntypeDesk]::ClassOf($h); texts = $texts; buttons = $buttons }
    }
    Say @($out)
  }
  "press" {
    # Presses a button (by its own window handle): through UI Automation's Invoke, as a click on it would; if that is
    # not to be had, with the button's own click message.
    $how = "invoke"
    try {
      Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
      $button = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr][long]$A)
      $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    } catch {
      $how = "click message ($($_.Exception.Message))"
      if (-not [SigntypeDesk]::ClickButton([long]$A)) { throw "the button could not be pressed" }
    }
    Say @{ ok = $true; how = $how }
  }
  "processes" {
    # Processes whose name or file holds $A (an uninstaller's copy of itself in the temp folder), with their parents.
    Say @(Get-CimInstance Win32_Process | Where-Object { "$($_.Name)".Contains($A) -or "$($_.ExecutablePath)".Contains($A) } | ForEach-Object { [ordered]@{ pid = $_.ProcessId; parent = $_.ParentProcessId; name = "$($_.Name)"; path = "$($_.ExecutablePath)"; line = "$($_.CommandLine)" } })
  }
  default { throw "no step named $Do" }
}
