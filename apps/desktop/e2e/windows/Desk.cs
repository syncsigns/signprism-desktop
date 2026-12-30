// The Windows desktop, driven for the e2e run on GitHub's throwaway Windows machine (desktop.ps1 compiles and calls
// this): real key presses sent through the system (SendInput), the window in front, a window's text, and a picture of
// the screen. desktop.ps1 refuses to run anywhere else.
using System;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public static class SigntypeDesk
{
    [StructLayout(LayoutKind.Sequential)]
    struct INPUT { public uint type; public InputUnion u; }

    [StructLayout(LayoutKind.Explicit)]
    struct InputUnion
    {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    struct GUITHREADINFO
    {
        public int cbSize; public uint flags; public IntPtr hwndActive; public IntPtr hwndFocus; public IntPtr hwndCapture;
        public IntPtr hwndMenuOwner; public IntPtr hwndMoveSize; public IntPtr hwndCaret; public RECT rcCaret;
    }

    delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc fn, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc fn, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int max);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attribute, out int value, int size);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll", SetLastError = true)] static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO info);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("ntdll.dll")] static extern int NtSuspendProcess(IntPtr process);
    [DllImport("ntdll.dll")] static extern int NtResumeProcess(IntPtr process);
    [DllImport("user32.dll", SetLastError = true)] static extern bool OpenClipboard(IntPtr h);
    [DllImport("user32.dll")] static extern bool CloseClipboard();
    [DllImport("user32.dll")] static extern uint EnumClipboardFormats(uint format);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClipboardFormatName(uint format, StringBuilder name, int max);
    [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr h);
    [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr h);
    [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr h);
    [DllImport("user32.dll")] internal static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] internal static extern IntPtr GetOpenClipboardWindow();
    [DllImport("winmm.dll")] internal static extern uint timeBeginPeriod(uint ms);
    [DllImport("user32.dll")] static extern bool PeekMessage(out MSG m, IntPtr h, uint min, uint max, uint remove);
    [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG m);
    [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG m);
    [StructLayout(LayoutKind.Sequential)]
    struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int x; public int y; }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, StringBuilder l, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")]
    static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("gdi32.dll", SetLastError = true)]
    static extern bool BitBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, uint rop);

    const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
    const uint KEYEVENTF_EXTENDEDKEY = 0x1, KEYEVENTF_KEYUP = 0x2, KEYEVENTF_UNICODE = 0x4;
    const uint MOUSEEVENTF_MOVE = 0x1, MOUSEEVENTF_LEFTDOWN = 0x2, MOUSEEVENTF_LEFTUP = 0x4, MOUSEEVENTF_ABSOLUTE = 0x8000;
    const uint WM_GETTEXT = 0x000D, WM_GETTEXTLENGTH = 0x000E, SMTO_ABORTIFHUNG = 0x2;

    /** A key by name: its virtual key, its scan code, and whether it is one of the extended keys (Right Control is). */
    static readonly Dictionary<string, ushort[]> Keys = new Dictionary<string, ushort[]>
    {
        { "RControl", new ushort[] { 0xA3, 0x1D, 1 } },
        { "LControl", new ushort[] { 0xA2, 0x1D, 0 } },
        { "RShift", new ushort[] { 0xA1, 0x36, 0 } },
        { "Escape", new ushort[] { 0x1B, 0x01, 0 } },
        { "Tab", new ushort[] { 0x09, 0x0F, 0 } },
        { "Enter", new ushort[] { 0x0D, 0x1C, 0 } },
        { "Delete", new ushort[] { 0x2E, 0x53, 1 } },
        { "A", new ushort[] { 0x41, 0x1E, 0 } },
        { "C", new ushort[] { 0x43, 0x2E, 0 } },
        { "V", new ushort[] { 0x56, 0x2F, 0 } },
        { "Z", new ushort[] { 0x5A, 0x2C, 0 } },
    };

    static void Send(INPUT[] inputs)
    {
        uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        if (sent != inputs.Length) throw new InvalidOperationException("SendInput sent " + sent + " of " + inputs.Length + " (error " + Marshal.GetLastWin32Error() + ")");
    }

    static INPUT KeyInput(string name, bool up)
    {
        ushort[] k;
        if (!Keys.TryGetValue(name, out k)) throw new ArgumentException("no key named " + name);
        uint flags = (up ? KEYEVENTF_KEYUP : 0) | (k[2] == 1 ? KEYEVENTF_EXTENDEDKEY : 0);
        INPUT i = new INPUT { type = INPUT_KEYBOARD };
        i.u.ki = new KEYBDINPUT { wVk = k[0], wScan = k[1], dwFlags = flags };
        return i;
    }

    public static void Key(string name, bool up) { Send(new[] { KeyInput(name, up) }); }

    /** The key down and up again, as a quick tap. */
    public static void Tap(string name)
    {
        Key(name, false);
        Thread.Sleep(60);
        Key(name, true);
    }

    /** A modifier held around another key, as a person types Control+C. */
    public static void Chord(string modifier, string name)
    {
        Key(modifier, false);
        Thread.Sleep(60);
        Key(name, false);
        Thread.Sleep(40);
        Key(name, true);
        Thread.Sleep(60);
        Key(modifier, true);
    }

    /** The key held for ms, repeating as a keyboard does (after 500 ms, every 33 ms), then let go. */
    public static void Hold(string name, int ms)
    {
        Key(name, false);
        int held = 500;
        Thread.Sleep(Math.Min(ms, 500));
        while (held < ms)
        {
            Key(name, false);
            Thread.Sleep(33);
            held += 33;
        }
        Key(name, true);
    }

    /** Text typed as characters (not keys), for the probe. */
    public static void TypeText(string text)
    {
        var inputs = new List<INPUT>();
        foreach (char c in text)
        {
            foreach (bool up in new[] { false, true })
            {
                INPUT i = new INPUT { type = INPUT_KEYBOARD };
                i.u.ki = new KEYBDINPUT { wVk = 0, wScan = c, dwFlags = KEYEVENTF_UNICODE | (up ? KEYEVENTF_KEYUP : 0) };
                inputs.Add(i);
            }
        }
        Send(inputs.ToArray());
    }

    /** A left click at a point on the screen. */
    public static void Click(int x, int y)
    {
        int w = GetSystemMetrics(0), h = GetSystemMetrics(1);
        INPUT move = new INPUT { type = INPUT_MOUSE };
        move.u.mi = new MOUSEINPUT { dx = (x * 65535) / Math.Max(1, w - 1), dy = (y * 65535) / Math.Max(1, h - 1), dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE };
        INPUT down = new INPUT { type = INPUT_MOUSE };
        down.u.mi = new MOUSEINPUT { dwFlags = MOUSEEVENTF_LEFTDOWN };
        INPUT up = new INPUT { type = INPUT_MOUSE };
        up.u.mi = new MOUSEINPUT { dwFlags = MOUSEEVENTF_LEFTUP };
        Send(new[] { move });
        Thread.Sleep(50);
        Send(new[] { down });
        Thread.Sleep(50);
        Send(new[] { up });
    }

    public static long Front() { return GetForegroundWindow().ToInt64(); }

    /**
     * Where the system sends keys: the window with the keyboard in the thread of the window in front (for a browser's
     * page, that may be a child of its top window), and that thread's active window. Zeros when it cannot be read.
     */
    public static long[] KeyboardFocus()
    {
        uint pid;
        uint thread = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
        var info = new GUITHREADINFO();
        info.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
        if (thread == 0 || !GetGUIThreadInfo(thread, ref info)) return new long[] { 0, 0 };
        return new long[] { info.hwndFocus.ToInt64(), info.hwndActive.ToInt64() };
    }

    public static uint PidOf(long hwnd)
    {
        uint pid;
        GetWindowThreadProcessId(new IntPtr(hwnd), out pid);
        return pid;
    }

    public static string ClassOf(long hwnd)
    {
        var s = new StringBuilder(256);
        GetClassName(new IntPtr(hwnd), s, s.Capacity);
        return s.ToString();
    }

    public static string TitleOf(long hwnd)
    {
        var s = new StringBuilder(512);
        GetWindowText(new IntPtr(hwnd), s, s.Capacity);
        return s.ToString();
    }

    public static RECT RectOf(long hwnd)
    {
        RECT r;
        GetWindowRect(new IntPtr(hwnd), out r);
        return r;
    }

    /**
     * Brings a window to the front: first as a program may (sharing input with the window in front for a moment), then,
     * if Windows refused, with a click on the window's title bar, as a person would. Gives how it got there, or "refused".
     */
    public static string Focus(long hwnd)
    {
        IntPtr h = new IntPtr(hwnd);
        if (IsIconic(h)) ShowWindow(h, 9);
        if (GetForegroundWindow() == h) return "already";
        uint me = GetCurrentThreadId();
        uint pid;
        uint front = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
        bool attached = front != 0 && front != me && AttachThreadInput(me, front, true);
        SetForegroundWindow(h);
        BringWindowToTop(h);
        if (attached) AttachThreadInput(me, front, false);
        for (int i = 0; i < 20 && GetForegroundWindow() != h; i++) Thread.Sleep(25);
        if (GetForegroundWindow() == h) return "asked";
        RECT r = RectOf(hwnd);
        Click((r.Left + r.Right) / 2, r.Top + 12);
        for (int i = 0; i < 40 && GetForegroundWindow() != h; i++) Thread.Sleep(25);
        return GetForegroundWindow() == h ? "clicked" : "refused";
    }

    /** The visible top-level windows of a process (or of every process, with pid 0). */
    public static List<long> WindowsOf(uint pid)
    {
        var found = new List<long>();
        EnumWindows((h, l) =>
        {
            uint p;
            GetWindowThreadProcessId(h, out p);
            if ((pid == 0 || p == pid) && IsWindowVisible(h)) found.Add(h.ToInt64());
            return true;
        }, IntPtr.Zero);
        return found;
    }

    /**
     * The visible top-level windows under this one in the z-order, nearest first, at most `max`: the windows Chromium
     * walks when Electron's setFocusable(false) deactivates a window on Windows (HWNDMessageHandler::Deactivate hands
     * the front to the first visible one, cloaked or not).
     */
    public static List<long> Below(long hwnd, int max)
    {
        var found = new List<long>();
        for (IntPtr h = GetWindow(new IntPtr(hwnd), 2); h != IntPtr.Zero && found.Count < max; h = GetWindow(h, 2))
        {
            if (IsWindowVisible(h)) found.Add(h.ToInt64());
        }
        return found;
    }

    /** A window's extended style (GWL_EXSTYLE): topmost 0x8, tool window 0x80, no-activate 0x8000000. */
    public static int ExStyle(long hwnd) { return GetWindowLong(new IntPtr(hwnd), -20); }

    /** Whether the system draws the window at all (DWMWA_CLOAKED): a cloaked window can still count as visible. */
    public static bool Cloaked(long hwnd)
    {
        int v;
        return DwmGetWindowAttribute(new IntPtr(hwnd), 14, out v, 4) == 0 && v != 0;
    }

    /** Every window inside this one (a dialog's text and buttons), in order. */
    public static List<long> ChildrenOf(long hwnd)
    {
        var found = new List<long>();
        EnumChildWindows(new IntPtr(hwnd), (h, l) => { found.Add(h.ToInt64()); return true; }, IntPtr.Zero);
        return found;
    }

    public static bool Enabled(long hwnd) { return IsWindowEnabled(new IntPtr(hwnd)) && IsWindowVisible(new IntPtr(hwnd)); }

    /** A click on a button, as the button's own message (BM_CLICK), posted so a modal box cannot hold this up. */
    public static bool ClickButton(long hwnd) { return PostMessage(new IntPtr(hwnd), 0x00F5, IntPtr.Zero, IntPtr.Zero); }

    /** The first window inside this one whose class names an edit box (Notepad's, or a form's text box). */
    public static long EditIn(long hwnd)
    {
        long found = 0;
        EnumChildWindows(new IntPtr(hwnd), (h, l) =>
        {
            string c = ClassOf(h.ToInt64());
            if (c.IndexOf("edit", StringComparison.OrdinalIgnoreCase) >= 0) { found = h.ToInt64(); return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    /** A window's text, asked of the window itself (WM_GETTEXT). */
    public static string TextOf(long hwnd)
    {
        IntPtr h = new IntPtr(hwnd), result;
        SendMessageTimeout(h, WM_GETTEXTLENGTH, IntPtr.Zero, IntPtr.Zero, SMTO_ABORTIFHUNG, 2000, out result);
        int length = result.ToInt32();
        var s = new StringBuilder(length + 2);
        SendMessageTimeout(h, WM_GETTEXT, new IntPtr(length + 1), s, SMTO_ABORTIFHUNG, 2000, out result);
        return s.ToString();
    }

    /**
     * A picture of the whole screen, with layered and see-through windows in it, saved as PNG. BitBlt with CAPTUREBLT
     * straight from the screen: Graphics.CopyFromScreen refuses CAPTUREBLT combined with SRCCOPY. The bitmap has no
     * alpha channel, so the picture is never saved see-through.
     */
    public static string Shot(string path)
    {
        const uint SRCCOPY = 0x00CC0020, CAPTUREBLT = 0x40000000;
        int x = GetSystemMetrics(76), y = GetSystemMetrics(77), w = GetSystemMetrics(78), h = GetSystemMetrics(79);
        using (var bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb))
        {
            using (var g = Graphics.FromImage(bmp))
            {
                IntPtr dst = g.GetHdc();
                IntPtr screen = GetDC(IntPtr.Zero);
                try
                {
                    if (!BitBlt(dst, 0, 0, w, h, screen, x, y, SRCCOPY | CAPTUREBLT))
                        throw new InvalidOperationException("BitBlt failed (error " + Marshal.GetLastWin32Error() + ")");
                }
                finally
                {
                    g.ReleaseHdc(dst);
                    ReleaseDC(IntPtr.Zero, screen);
                }
            }
            bmp.Save(path, ImageFormat.Png);
        }
        return w + "x" + h;
    }

    public static void DpiAware() { SetProcessDPIAware(); }

    public static string ProcessName(uint pid)
    {
        try { return Process.GetProcessById((int)pid).ProcessName; } catch { return ""; }
    }

    /** The formats that ask clipboard histories and the cloud clipboard to skip what is on the clipboard. */
    static readonly string[] Marks = { "ExcludeClipboardContentFromMonitorProcessing", "CanIncludeInClipboardHistory", "CanUploadToCloudClipboard" };

    /**
     * Every format on the clipboard now, as the system lists it: its number, its name, and for the marks their size
     * and first bytes. Opens the clipboard for a moment, as any app reading it does; changes nothing.
     */
    public static string[] ClipboardFormats()
    {
        bool open = false;
        for (int i = 0; i < 40 && !(open = OpenClipboard(IntPtr.Zero)); i++) Thread.Sleep(25);
        if (!open) throw new InvalidOperationException("the clipboard stayed open by " + ClipboardOpener());
        var found = new List<string>();
        try
        {
            for (uint f = EnumClipboardFormats(0); f != 0; f = EnumClipboardFormats(f))
            {
                var name = new StringBuilder(256);
                string n = GetClipboardFormatName(f, name, name.Capacity) > 0 ? name.ToString() : StandardFormat(f);
                found.Add(f + " " + n + (Array.IndexOf(Marks, n) >= 0 ? " " + BytesOf(f) : ""));
            }
        }
        finally { CloseClipboard(); }
        return found.ToArray();
    }

    static string BytesOf(uint format)
    {
        IntPtr h = GetClipboardData(format);
        if (h == IntPtr.Zero) return "(no data)";
        long size = (long)GlobalSize(h).ToUInt64();
        IntPtr p = GlobalLock(h);
        if (p == IntPtr.Zero) return "(" + size + " bytes, not readable)";
        try
        {
            var b = new byte[Math.Min(size, 8)];
            Marshal.Copy(p, b, 0, b.Length);
            return "(" + size + " bytes: " + BitConverter.ToString(b) + ")";
        }
        finally { GlobalUnlock(h); }
    }

    static string StandardFormat(uint f)
    {
        switch (f)
        {
            case 1: return "CF_TEXT";
            case 2: return "CF_BITMAP";
            case 7: return "CF_OEMTEXT";
            case 8: return "CF_DIB";
            case 13: return "CF_UNICODETEXT";
            case 15: return "CF_HDROP";
            case 16: return "CF_LOCALE";
            case 17: return "CF_DIBV5";
            default: return "(a standard format)";
        }
    }

    /** Who has the clipboard open now: its process's id and name, or "" when nobody has. */
    internal static string ClipboardOpener()
    {
        IntPtr h = GetOpenClipboardWindow();
        if (h == IntPtr.Zero) return "";
        uint pid = PidOf(h.ToInt64());
        return pid + " " + ProcessName(pid);
    }

    /**
     * A Notepad this run started (by its window) held still, as a slow app is: from the moment the clipboard next
     * changes (the app writes the English, right before its keys) until 1.5 s after the paste's keys have gone out, and
     * never past 4.5 s (Windows calls a window that has not taken its messages for 5 s not answering). Writes the file
     * `armed` once it is watching. Gives what happened, with times: the keys as the system gave them out, when it was
     * held and let go, then for 1.5 s who had the clipboard open and Notepad's text.
     */
    public static OrderedDictionary HoldAtPaste(long hwnd, string armed)
    {
        timeBeginPeriod(1);
        uint pid = PidOf(hwnd);
        var clock = Stopwatch.StartNew();
        var keys = new List<string>();
        var r = new OrderedDictionary();
        long writtenMs = -1, heldAt = -1, letGoAt = -1;
        bool pasteBeforeHold = false, letGo = false;
        string ended = "no change of the clipboard in 30 s";
        using (var watch = new KeyWatch(clock, line => keys.Add(line)))
        {
            uint seq = GetClipboardSequenceNumber();
            File.WriteAllText(armed, "");
            try
            {
                while (clock.ElapsedMilliseconds < 30000)
                {
                    Pump();
                    if (heldAt < 0 && GetClipboardSequenceNumber() != seq)
                    {
                        writtenMs = clock.ElapsedMilliseconds;
                        pasteBeforeHold = watch.PasteSeen;
                        if (HoldStill(pid, false) != 0) { ended = "could not be held"; break; }
                        heldAt = clock.ElapsedMilliseconds;
                    }
                    if (heldAt >= 0)
                    {
                        if (watch.PasteSeen && clock.ElapsedMilliseconds - watch.PasteMs >= 1500) { ended = "1.5 s after the paste"; break; }
                        if (clock.ElapsedMilliseconds - heldAt >= 4500) { ended = "4.5 s, the most"; break; }
                    }
                    Thread.Sleep(1);
                }
            }
            finally
            {
                if (heldAt >= 0) { letGo = HoldStill(pid, true) == 0; letGoAt = clock.ElapsedMilliseconds; }
            }
            r["ended"] = ended;
            r["englishWrittenMs"] = writtenMs;
            r["heldMs"] = heldAt;
            r["pasteKeysMs"] = watch.PasteMs;
            r["pasteBeforeHold"] = pasteBeforeHold;
            r["letGoMs"] = letGoAt;
            r["letGo"] = letGo;
            r["after"] = After(clock, hwnd, () => Pump());
            r["keys"] = keys.ToArray();
        }
        return r;
    }

    /** For 1.5 s: each change of who has the clipboard open, and of the window's text, with times. */
    internal static string[] After(Stopwatch clock, long hwnd, Action pump)
    {
        var seen = new List<string>();
        long edit = EditIn(hwnd);
        if (edit == 0) edit = hwnd;
        string opener = null, text = null;
        long until = clock.ElapsedMilliseconds + 1500, nextText = 0;
        while (clock.ElapsedMilliseconds < until)
        {
            pump();
            string o = ClipboardOpener();
            if (o != opener) { opener = o; seen.Add(clock.ElapsedMilliseconds + " clipboard open by: " + (o == "" ? "nobody" : o)); }
            if (clock.ElapsedMilliseconds >= nextText)
            {
                nextText = clock.ElapsedMilliseconds + 50;
                string t = TextOf(edit);
                if (t != text) { text = t; seen.Add(clock.ElapsedMilliseconds + " text: \"" + t + "\""); }
            }
            Thread.Sleep(2);
        }
        return seen.ToArray();
    }

    static void Pump()
    {
        MSG m;
        while (PeekMessage(out m, IntPtr.Zero, 0, 0, 1)) { TranslateMessage(ref m); DispatchMessage(ref m); }
    }

    /** Holds a process still (every thread suspended), as a slow or busy app is, or lets it go again. 0 when done. */
    public static int HoldStill(uint pid, bool letGo)
    {
        IntPtr h = OpenProcess(0x0800, false, pid); // PROCESS_SUSPEND_RESUME
        if (h == IntPtr.Zero) throw new InvalidOperationException("no process " + pid + " (error " + Marshal.GetLastWin32Error() + ")");
        try { return letGo ? NtResumeProcess(h) : NtSuspendProcess(h); }
        finally { CloseHandle(h); }
    }
}

/**
 * The keys as the system gives them out to every app (a low-level hook), with times, in the order they went in. The
 * paste is seen when V goes down with Control down. The thread that makes it must take its messages.
 */
public sealed class KeyWatch : IDisposable
{
    delegate IntPtr LowLevelProc(int code, IntPtr w, IntPtr l);
    [StructLayout(LayoutKind.Sequential)]
    struct KBDLLHOOKSTRUCT { public uint vk; public uint scan; public uint flags; public uint time; public IntPtr extra; }
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int id, LowLevelProc fn, IntPtr mod, uint thread);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);

    readonly LowLevelProc proc;
    readonly IntPtr hook;
    readonly Stopwatch clock;
    readonly Action<string> say;
    bool control;
    public volatile bool PasteSeen;
    public long PasteMs = -1;

    /** Looks for the next paste only: one seen before is forgotten. */
    public void Rearm() { PasteSeen = false; PasteMs = -1; }

    public KeyWatch(Stopwatch clock, Action<string> say)
    {
        this.clock = clock;
        this.say = say;
        proc = OnKey;
        hook = SetWindowsHookEx(13, proc, GetModuleHandle(null), 0);
        if (hook == IntPtr.Zero) throw new InvalidOperationException("no key hook (error " + Marshal.GetLastWin32Error() + ")");
    }

    static string Name(uint vk)
    {
        switch (vk)
        {
            case 0x11: return "Control";
            case 0xA2: return "LControl";
            case 0xA3: return "RControl";
            case 0x0D: return "Enter";
            case 0x09: return "Tab";
            case 0x1B: return "Escape";
            default: return vk >= 0x41 && vk <= 0x5A ? ((char)vk).ToString() : "0x" + vk.ToString("X2");
        }
    }

    IntPtr OnKey(int code, IntPtr w, IntPtr l)
    {
        if (code >= 0)
        {
            var k = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(l, typeof(KBDLLHOOKSTRUCT));
            bool up = (k.flags & 0x80) != 0;
            if (k.vk == 0x11 || k.vk == 0xA2 || k.vk == 0xA3) control = !up;
            say(clock.ElapsedMilliseconds + " key " + (up ? "up " : "down ") + Name(k.vk) + ((k.flags & 0x10) != 0 ? "" : " (not sent by a program)"));
            if (!up && k.vk == 0x56 && control && !PasteSeen) { PasteMs = clock.ElapsedMilliseconds; PasteSeen = true; }
        }
        return CallNextHookEx(hook, code, w, l);
    }

    public void Dispose() { UnhookWindowsHookEx(hook); }
}

/**
 * The test's own app, slow to take the paste: a window with a text box that, once armed (the file "<log>.arm"), is
 * busy in one of its messages from the moment the clipboard next changes (the app writes the English, right before
 * its keys) until 1.5 s after the paste's keys have gone out, never past 4.5 s. Every message the text box gets that
 * matters here (keys, characters, paste, undo, focus) is written to the log with its time, and its text after each.
 */
public sealed class SigntypeBusy : Form
{
    const int WM_APP = 0x8000;
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, int msg, IntPtr w, IntPtr l);

    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly string log;
    readonly object writing = new object();
    KeyWatch watch;
    IntPtr me;
    bool wasBusy;

    public static void Run(string log) { Application.Run(new SigntypeBusy(log)); }

    SigntypeBusy(string log)
    {
        this.log = log;
        Text = "Busy app";
        Width = 520;
        Height = 320;
        StartPosition = FormStartPosition.CenterScreen;
        Controls.Add(new LoggedBox(this) { Multiline = true, Dock = DockStyle.Fill });
        Shown += (s, e) => Activate();
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        me = Handle;
        var keys = new Thread(() => { watch = new KeyWatch(clock, Note); Application.Run(); }) { IsBackground = true };
        keys.Start();
        new Thread(WatchClipboard) { IsBackground = true }.Start();
    }

    void WatchClipboard()
    {
        SigntypeDesk.timeBeginPeriod(1);
        while (!File.Exists(log + ".arm")) Thread.Sleep(20);
        uint seq = SigntypeDesk.GetClipboardSequenceNumber();
        // The paste to wait for is the next one: a take typed here before (Type it's first text) is not it.
        var w = watch;
        if (w != null) w.Rearm();
        Note("armed" + (w == null ? " (the key watch is not up yet)" : ""));
        File.WriteAllText(log + ".armed", "");
        while (SigntypeDesk.GetClipboardSequenceNumber() == seq) Thread.Sleep(1);
        Note("the clipboard changed (the English written)");
        // A message posted now is taken before any key that comes after it.
        PostMessage(me, WM_APP, IntPtr.Zero, IntPtr.Zero);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WM_APP && !wasBusy)
        {
            wasBusy = true;
            long start = clock.ElapsedMilliseconds;
            Note("busy");
            string ended = "4.5 s, the most";
            while (clock.ElapsedMilliseconds - start < 4500)
            {
                var w = watch;
                if (w != null && w.PasteSeen && clock.ElapsedMilliseconds - w.PasteMs >= 1500) { ended = "1.5 s after the paste"; break; }
                Thread.Sleep(1);
            }
            Note("busy no more: " + ended);
            return;
        }
        base.WndProc(ref m);
    }

    internal void Note(string what)
    {
        lock (writing) File.AppendAllText(log, clock.ElapsedMilliseconds + " " + what + Environment.NewLine);
    }

    sealed class LoggedBox : TextBox
    {
        readonly SigntypeBusy owner;
        public LoggedBox(SigntypeBusy owner) { this.owner = owner; }

        static string NameOf(int msg)
        {
            switch (msg)
            {
                case 0x0100: return "WM_KEYDOWN";
                case 0x0101: return "WM_KEYUP";
                case 0x0102: return "WM_CHAR";
                case 0x0104: return "WM_SYSKEYDOWN";
                case 0x0105: return "WM_SYSKEYUP";
                case 0x0302: return "WM_PASTE";
                case 0x0304: return "WM_UNDO";
                case 0x00C7: return "EM_UNDO";
                case 0x0007: return "WM_SETFOCUS";
                case 0x0008: return "WM_KILLFOCUS";
                default: return null;
            }
        }

        protected override void WndProc(ref Message m)
        {
            string name = NameOf(m.Msg);
            if (name != null)
            {
                string more = "";
                if (m.Msg == 0x0302)
                {
                    string opener = SigntypeDesk.ClipboardOpener();
                    string text;
                    try { text = Clipboard.ContainsText() ? "\"" + Clipboard.GetText() + "\"" : "(no text)"; }
                    catch (Exception e) { text = "(not read: " + e.Message + ")"; }
                    more = "; clipboard open by: " + (opener == "" ? "nobody" : opener) + "; the clipboard: " + text;
                }
                owner.Note(name + " 0x" + m.WParam.ToInt64().ToString("X") + more);
            }
            base.WndProc(ref m);
            if (name != null && name != "WM_KEYUP" && name != "WM_SETFOCUS" && name != "WM_KILLFOCUS") owner.Note("text: \"" + Text + "\"");
        }
    }
}
