using System;
using System.Diagnostics;
using System.Drawing;
using System.Security.Principal;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

namespace Aiyou
{
    public sealed class ScreenshotShortcut : NativeWindow, IDisposable
    {
        private const string SettingsKey = @"Software\AIYOUcodex\Screenshot";
        private const string Setting = "HotKey";
        private const int HotKeyMessage = 0x0312;
        private const int QueryMessage = 0x8001; // WM_APP + 1
        private const int ShowMessage = 0x8002;
        private const int CaptureRequest = 0x8003;
        private const int CaptureMessage = 0x8004;
        private bool captureQueued;
        private const int Ready = 1 << 30, Active = 1 << 29, Configuring = 1 << 28;
        private static readonly IntPtr MessageOnly = new IntPtr(-3);
        private bool queued;
        private Form editor;
        private Keys savedBinding;
        private int activeId;
        private bool configuring;

        [DllImport("user32.dll")]
        private static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint key);
        [DllImport("user32.dll")]
        private static extern bool UnregisterHotKey(IntPtr window, int id);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr handle, out int pid);
        [DllImport("advapi32.dll")]
        private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
        [DllImport("kernel32.dll")]
        private static extern bool CloseHandle(IntPtr handle);
        [DllImport("user32.dll")]
        private static extern bool AllowSetForegroundWindow(int pid);
        [DllImport("user32.dll")]
        private static extern IntPtr SendMessageTimeout(IntPtr handle, int msg, IntPtr wp, IntPtr lp, uint flags, uint ms, out IntPtr result);
        [DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr handle, int msg, IntPtr wp, IntPtr lp);

        public event EventHandler Pressed;
        public event EventHandler Configured;

        private static string Caption(string root)
        {
            using (var user = WindowsIdentity.GetCurrent())
                return "AIYOUcodex.Screenshot." + user.User.Value + "." + root;
        }

        // Only the existing tray owns the global binding. The client never
        // constructs a NativeWindow, reads the registry or registers a hotkey.
        private static IntPtr TrayWindow(string root, bool foreground)
        {
            IntPtr handle = FindWindowEx(MessageOnly, IntPtr.Zero, null, Caption(root));
            int pid;
            if (handle == IntPtr.Zero || GetWindowThreadProcessId(handle, out pid) == 0)
                throw new InvalidOperationException("截图托盘未运行");
            using (var owner = Process.GetProcessById(pid))
            {
                IntPtr token;
                if (!OpenProcessToken(owner.Handle, 8, out token)) throw new UnauthorizedAccessException();
                try
                {
                    using (var other = new WindowsIdentity(token))
                    using (var self = WindowsIdentity.GetCurrent())
                        if (!self.User.Equals(other.User)) throw new UnauthorizedAccessException();
                }
                finally { CloseHandle(token); }
            }
            if (foreground) AllowSetForegroundWindow(pid);
            return handle;
        }

        // Never overload QueryMessage: older tray builds treat any nonzero
        // parameter as a shortcut edit request.
        public static object CaptureRegion(string root)
        {
            IntPtr handle = TrayWindow(root, true), result;
            if (SendMessageTimeout(handle, CaptureRequest, IntPtr.Zero, IntPtr.Zero,
                                   2, 1200, out result) == IntPtr.Zero || result.ToInt32() != Ready)
                throw new InvalidOperationException("截图托盘暂不可用，请关闭快捷键窗口或重新启动 AIYOUcodex。");
            return new { opened = true };
        }

        public static object Query(string root, bool configure)
        {
            IntPtr handle = TrayWindow(root, configure);
            IntPtr result;
            if (SendMessageTimeout(handle, QueryMessage, new IntPtr(configure ? 1 : 0), IntPtr.Zero,
                                   2, 1200, out result) == IntPtr.Zero || (result.ToInt32() & Ready) == 0)
                throw new InvalidOperationException("截图托盘未响应");
            int state = result.ToInt32();
            Keys saved = (Keys)(state & ~(Ready | Active | Configuring));
            return new { shortcut = saved == Keys.None ? "" : Describe(saved),
                         active = (state & Active) != 0, configuring = (state & Configuring) != 0 };
        }

        public ScreenshotShortcut(string root)
        {
            using (RegistryKey settings = Registry.CurrentUser.OpenSubKey(SettingsKey))
            {
                var setting = settings == null ? null : settings.GetValue(Setting);
                if (setting is int && IsSupported((Keys)(int)setting))
                    savedBinding = (Keys)(int)setting;
            }
            CreateHandle(new CreateParams { Parent = MessageOnly, Caption = Caption(root) });
            if (savedBinding != Keys.None && TryRegister(1, savedBinding)) activeId = 1;
        }

        public string MenuText
        {
            get
            {
                if (savedBinding == Keys.None) return "配置截图快捷键…";
                return "配置截图快捷键…（" + (activeId == 0 ? "未生效" : Describe(savedBinding)) + "）";
            }
        }

        public static bool IsSupported(Keys binding)
        {
            Keys key = binding & Keys.KeyCode;
            Keys modifiers = binding & Keys.Modifiers;
            return (modifiers & (Keys.Control | Keys.Alt)) != 0 &&
                (modifiers & ~(Keys.Control | Keys.Alt | Keys.Shift)) == 0 &&
                ((key >= Keys.A && key <= Keys.Z) || (key >= Keys.D0 && key <= Keys.D9) ||
                 (key >= Keys.F1 && key <= Keys.F11));
        }

        private static string Describe(Keys binding)
        {
            return new KeysConverter().ConvertToInvariantString(binding);
        }

        private bool TryRegister(int id, Keys binding)
        {
            uint modifiers = 0x4000; // MOD_NOREPEAT
            if ((binding & Keys.Alt) != 0) modifiers |= 0x0001;
            if ((binding & Keys.Control) != 0) modifiers |= 0x0002;
            if ((binding & Keys.Shift) != 0) modifiers |= 0x0004;
            return RegisterHotKey(Handle, id, modifiers, (uint)(binding & Keys.KeyCode));
        }

        private string Save(Keys binding)
        {
            if (activeId != 0 && binding == savedBinding) return null;
            int nextId = 0;
            if (binding != Keys.None) nextId = activeId == 1 ? 2 : 1;
            if (nextId != 0 && !TryRegister(nextId, binding))
                return "此组合无法注册，请换一个快捷键。当前设置已保留。";
            try
            {
                using (RegistryKey settings = Registry.CurrentUser.CreateSubKey(SettingsKey))
                {
                    if (binding == Keys.None) settings.DeleteValue(Setting, false);
                    else settings.SetValue(Setting, (int)binding, RegistryValueKind.DWord);
                }
            }
            catch
            {
                if (nextId != 0) UnregisterHotKey(Handle, nextId);
                return "无法保存快捷键。当前设置已保留。";
            }
            if (activeId != 0) UnregisterHotKey(Handle, activeId);
            activeId = nextId;
            savedBinding = binding;
            return null;
        }

        public void Configure()
        {
            if (configuring) { if (editor != null) editor.Activate(); return; }
            configuring = true;
            try
            {
                using (var dialog = new Form {
                    Text = "截图快捷键", StartPosition = FormStartPosition.CenterScreen,
                    FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false,
                    AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, KeyPreview = true
                })
                {
                    editor = dialog;
                    Keys draft = savedBinding;
                    var controls = new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.TopDown, Padding = new Padding(12) };
                    var row = new FlowLayoutPanel { AutoSize = true };
                    var input = new TextBox { ReadOnly = true, Width = 300, AccessibleName = "当前录入的快捷键", Text = draft == Keys.None ? "等待输入" : Describe(draft) };
                    var save = new Button { Text = "保存", AutoSize = true, Enabled = draft != Keys.None };
                    var clear = new Button { Text = "清除", AutoSize = true };
                    var cancel = new Button { Text = "取消", AutoSize = true, DialogResult = DialogResult.Cancel };
                    controls.Controls.Add(new Label { Text = "按下 Ctrl 或 Alt 加字母、数字或 F1–F11。可同时按 Shift。", AutoSize = true });
                    controls.Controls.Add(input);
                    row.Controls.AddRange(new Control[] { save, clear, cancel });
                    controls.Controls.Add(row);
                    dialog.Controls.Add(controls);
                    dialog.CancelButton = cancel;
                    dialog.Shown += (sender, args) => input.Focus();
                    dialog.KeyDown += (sender, args) =>
                    {
                        if (args.KeyCode == Keys.ControlKey || args.KeyCode == Keys.ShiftKey || args.KeyCode == Keys.Menu ||
                            (args.Modifiers & (Keys.Control | Keys.Alt)) == 0) return;
                        draft = IsSupported(args.KeyData) ? args.KeyData : Keys.None;
                        save.Enabled = draft != Keys.None;
                        input.Text = save.Enabled ? Describe(draft) : "请选择支持的按键组合";
                        args.SuppressKeyPress = true;
                    };
                    Action<Keys> apply = binding =>
                    {
                        string error = Save(binding);
                        if (error == null) dialog.DialogResult = DialogResult.OK;
                        else MessageBox.Show(dialog, error, dialog.Text);
                    };
                    save.Click += (sender, args) => apply(draft);
                    clear.Click += (sender, args) => apply(Keys.None);
                    dialog.ShowDialog();
                }
            }
            finally
            {
                editor = null;
                configuring = false;
                if (Configured != null) Configured(this, EventArgs.Empty);
            }
        }

        protected override void WndProc(ref Message message)
        {
            if (message.Msg == CaptureRequest)
            {
                if (!configuring && !queued && !captureQueued && Pressed != null)
                    captureQueued = PostMessage(Handle, CaptureMessage, IntPtr.Zero, IntPtr.Zero);
                message.Result = captureQueued ? new IntPtr(Ready) : IntPtr.Zero;
                return;
            }
            if (message.Msg == CaptureMessage && captureQueued)
            {
                captureQueued = false;
                if (!configuring && Pressed != null) Pressed(this, EventArgs.Empty);
                return;
            }
            if (message.Msg == QueryMessage)
            {
                // Reply before opening the modal editor. The client can then
                // quit immediately and subsequent requests reuse that editor.
                if (message.WParam != IntPtr.Zero && !queued)
                {
                    queued = PostMessage(Handle, ShowMessage, IntPtr.Zero, IntPtr.Zero);
                    if (!queued) { message.Result = IntPtr.Zero; return; }
                }
                message.Result = new IntPtr(Ready | (int)savedBinding | (activeId != 0 ? Active : 0)
                    | (queued || configuring ? Configuring : 0));
                return;
            }
            if (message.Msg == ShowMessage && queued)
            {
                queued = false;
                Configure();
                return;
            }
            if (message.Msg == HotKeyMessage && activeId != 0 && message.WParam.ToInt32() == activeId)
            {
                if (!configuring && Pressed != null) Pressed(this, EventArgs.Empty);
                return;
            }
            base.WndProc(ref message);
        }

        public void Dispose()
        {
            if (activeId != 0) UnregisterHotKey(Handle, activeId);
            activeId = 0;
            DestroyHandle();
        }
    }
}
