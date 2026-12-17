// Compiled by Windows PowerShell 5.1. Captured pixels and annotations stay in
// the tray process. Only an explicitly requested crop goes to the OCR worker.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace Aiyou
{
    public sealed class ScreenshotEditor : Form
    {
        enum Tool { Move, Box, Oval, Line, Arrow, Pen, Mosaic, Text, Number, Color, Undo, Ocr, Translate, Pin, Save, Copy, Cancel }
        enum Drag { None, PickWindow, Select, Resize, Move, Draw }
        const int LeftEdge = 1, TopEdge = 2, RightEdge = 4, BottomEdge = 8;
        static readonly Color Blue = Color.FromArgb(22, 107, 251);
        static readonly string[] Hints = { "移动选区", "矩形", "椭圆", "直线", "箭头", "画笔", "马赛克", "文字", "序号",
            "标注颜色", "撤销 · Ctrl+Z", "提取文字", "翻译", "钉在桌面", "保存 · Ctrl+S", "复制截图 · Enter", "取消 · Esc" };
        static ScreenshotEditor active;
        static bool pending;
        readonly string scripts, node;
        readonly Bitmap original;
        readonly List<WindowFrame> windows;
        Rectangle preview, previewScreen;
        readonly ToolTip tips = new ToolTip { InitialDelay = 260, ReshowDelay = 80 };
        readonly Panel bar = new Panel { BackColor = Color.White, Visible = false };
        readonly List<Mark> marks = new List<Mark>();
        readonly int unit;
        readonly Font ui;
        readonly Color veil = Color.FromArgb(148, 0, 0, 0);
        Rectangle region, beforeDrag;
        Point anchor;
        Tool tool;
        Drag drag;
        int edges;
        Color ink = Color.FromArgb(235, 60, 59);
        Mark draft;
        TextBox typing;

        [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
        public static void EnableDpiAwareness()
        {
            try { perMonitor = SetThreadDpiAwarenessContext(new IntPtr(-4)) != IntPtr.Zero; } // Per-monitor v2
            catch (EntryPointNotFoundException) { }
        }

        // Freeze only geometry, in front-to-back order, before our own overlay
        // exists. Mouse movement must not query the live window list.
        static bool perMonitor;
        const int ExtendedStyle = -20, ClickThrough = 0x20, FrameBounds = 9, Cloaked = 14;
        const uint OwnerWindow = 4;
        delegate bool WindowCallback(IntPtr hwnd, IntPtr data);
        [StructLayout(LayoutKind.Sequential)]
        struct NativeRect { public int Left, Top, Right, Bottom; }
        [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback callback, IntPtr data);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
        [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint relation);
        [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out NativeRect rect);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int size);
        [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowStyle(IntPtr hwnd, int index);
        [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out NativeRect rect, int size);
        [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);

        struct WindowFrame
        {
            public Rectangle Hit, Crop;
            public WindowFrame(Rectangle hit, Rectangle crop) { Hit = hit; Crop = crop; }
        }

        static Rectangle LocalBounds(Rectangle desktop, Rectangle window)
        {
            Rectangle visible = Rectangle.Intersect(desktop, window);
            if (visible.Width < 4 || visible.Height < 4) return Rectangle.Empty;
            visible.Offset(-desktop.Left, -desktop.Top);
            return visible;
        }

        static Rectangle VisibleBounds(IntPtr hwnd, Rectangle desktop)
        {
            if (hwnd == IntPtr.Zero || !IsWindowVisible(hwnd) || IsIconic(hwnd)) return Rectangle.Empty;
            int cloaked;
            if (DwmGetWindowAttribute(hwnd, Cloaked, out cloaked, sizeof(int)) == 0 && cloaked != 0) return Rectangle.Empty;
            NativeRect rect;
            // DWMWA_EXTENDED_FRAME_BOUNDS omits invisible resize margins. Its
            // coordinates are physical pixels, as is the per-monitor capture.
            if (!perMonitor || DwmGetWindowAttribute(hwnd, FrameBounds, out rect, Marshal.SizeOf(typeof(NativeRect))) != 0) {
                if (!GetWindowRect(hwnd, out rect)) return Rectangle.Empty;
            }
            return LocalBounds(desktop, Rectangle.FromLTRB(rect.Left, rect.Top, rect.Right, rect.Bottom));
        }

        static List<WindowFrame> SnapshotWindows(Rectangle desktop)
        {
            var frames = new List<WindowFrame>();
            var name = new StringBuilder(256);
            EnumWindows(delegate(IntPtr hwnd, IntPtr data) {
                try {
                    // Ignore click-through layers, desktop surfaces, shadows and transient tips.
                    if ((GetWindowStyle(hwnd, ExtendedStyle) & ClickThrough) != 0 || GetClassName(hwnd, name, name.Capacity) == 0) return true;
                    string cls = name.ToString();
                    switch (cls) {
                        case "Progman": case "WorkerW": case "tooltips_class32": case "SysShadow":
                        case "IME": case "MSCTFIME UI": return true;
                    }
                    Rectangle hit = VisibleBounds(hwnd, desktop);
                    if (hit.IsEmpty) return true;
                    Rectangle crop = hit;
                    if (cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd") crop = Rectangle.Empty;
                    if (cls == "#32768") {
                        // Popup menu outside the title bar still belongs to its owner.
                        var owner = VisibleBounds(GetWindow(hwnd, OwnerWindow), desktop);
                        if (!owner.IsEmpty) crop = owner;
                    }
                    frames.Add(new WindowFrame(hit, crop));
                    return true;
                } catch (DllNotFoundException) { return false; }
                  catch (EntryPointNotFoundException) { return false; }
            }, IntPtr.Zero);
            return frames;
        }
        static Rectangle WindowAt(List<WindowFrame> frames, Point point)
        {
            foreach (var frame in frames) if (frame.Hit.Contains(point)) return frame.Crop;
            return Rectangle.Empty;
        }

        void PreviewAt(Point point)
        {
            if (!region.IsEmpty || drag != Drag.None) return;
            Rectangle next = WindowAt(windows, point);
            if (preview == next && previewScreen.Contains(point)) return;
            if (!previewScreen.Contains(point))
                previewScreen = RectangleToClient(Screen.FromPoint(PointToScreen(point)).Bounds);
            preview = next;
            Invalidate();
        }

        public static void Open(string scripts, string node)
        {
            if (active != null) { active.Activate(); return; }
            if (pending) return;
            pending = true;
            // Wait for the tray popup to dismiss before freezing the desktop.
            var delay = new System.Windows.Forms.Timer { Interval = 115 };
            delay.Tick += delegate {
                delay.Dispose();
                pending = false;
                Bitmap frame = null;
                try {
                    Rectangle bounds = SystemInformation.VirtualScreen;
                    var windows = SnapshotWindows(bounds);
                    frame = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppRgb);
                    using (Graphics g = Graphics.FromImage(frame))
                        g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size, CopyPixelOperation.SourceCopy);
                    active = new ScreenshotEditor(scripts, node, frame, bounds, windows);
                    frame = null;
                    active.Show();
                    active.Bounds = bounds;
                    active.Activate();
                    active.PreviewAt(active.PointToClient(Cursor.Position));
                }
                catch {
                    if (frame != null) frame.Dispose();
                    if (active != null) active.Dispose();
                    MessageBox.Show("无法读取当前桌面。请尝试托盘中的系统截图工具。", "AIYOUcodex 截图");
                }
            };
            delay.Start();
        }

        ScreenshotEditor(string scripts, string node, Bitmap frame, Rectangle desktop, List<WindowFrame> windows)
        {
            this.scripts = scripts;
            this.node = node;
            this.windows = windows;
            original = frame;
            AutoScaleMode = AutoScaleMode.None;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            TopMost = KeyPreview = DoubleBuffered = true;
            Bounds = desktop;
            Text = "AIYOUcodex 截图与标注";
            Cursor = Cursors.Cross;
            using (var g = Graphics.FromHwnd(IntPtr.Zero))
                unit = Math.Max(32, (int)Math.Round(38 * g.DpiX / 96));
            ui = new Font("Microsoft YaHei UI", unit * .36f, FontStyle.Regular, GraphicsUnit.Pixel);
            Controls.Add(bar);
            bar.Cursor = Cursors.Default;
            for (int i = 0; i < Hints.Length; i++) {
                Tool action = (Tool)i;
                var button = new IconButton { AccessibleName = Hints[i], Cursor = Cursors.Hand, TabStop = false };
                tips.SetToolTip(button, Hints[i]);
                button.Paint += (sender, args) => PaintButton(args.Graphics, action, button);
                button.Click += delegate { Apply(action); };
                bar.Controls.Add(button);
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) {
                if (active == this) active = null;
                tips.Dispose();
                ui.Dispose();
                original.Dispose();
            }
            base.Dispose(disposing);
        }

        sealed class Mark
        {
            public Tool Kind;
            public Point A, B;
            public Color Ink;
            public string Caption;
            public readonly List<Point> Path = new List<Point>();
            public void Offset(int dx, int dy)
            {
                A.Offset(dx, dy); B.Offset(dx, dy);
                for (int i = 0; i < Path.Count; i++) Path[i] = new Point(Path[i].X + dx, Path[i].Y + dy);
            }
            public void Draw(Graphics g, Bitmap source, int size)
            {
                Rectangle r = Rect(A, B);
                int width = Math.Max(2, size / 12);
                using (var pen = new Pen(Ink, width))
                using (var brush = new SolidBrush(Ink)) {
                    pen.LineJoin = LineJoin.Round;
                    pen.StartCap = pen.EndCap = LineCap.Round;
                    if (Kind == Tool.Pen) {
                        if (Path.Count > 1) g.DrawLines(pen, Path.ToArray());
                        else g.FillEllipse(brush, A.X - width / 2, A.Y - width / 2, width, width);
                    } else if (Kind == Tool.Arrow) {
                        using (var head = new AdjustableArrowCap(4, 5)) {
                            pen.CustomEndCap = head;
                            g.DrawLine(pen, A, B);
                        }
                    } else if (Kind == Tool.Line) g.DrawLine(pen, A, B);
                    else if (Kind == Tool.Number || Kind == Tool.Text) {
                        bool number = Kind == Tool.Number;
                        using (var font = new Font("Microsoft YaHei UI", size * (number ? .41f : .55f), FontStyle.Bold, GraphicsUnit.Pixel)) {
                            if (number) {
                                int radius = size * 2 / 5;
                                var circle = new Rectangle(A.X - radius, A.Y - radius, radius * 2, radius * 2);
                                g.FillEllipse(brush, circle);
                                using (var center = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                                    g.DrawString(Caption, font, Ink.GetBrightness() > .7f ? Brushes.Black : Brushes.White, circle, center);
                            } else g.DrawString(Caption, font, brush, A);
                        }
                    } else if (r.Width > 0 && r.Height > 0) {
                        if (Kind == Tool.Box) g.DrawRectangle(pen, r);
                        if (Kind == Tool.Oval) g.DrawEllipse(pen, r);
                        if (Kind == Tool.Mosaic) {
                            // Downsample the frozen pixels once per block; never read the live screen.
                            int block = Math.Max(10, size / 3);
                            using (var tiny = new Bitmap(Math.Max(1, r.Width / block), Math.Max(1, r.Height / block))) {
                                using (var sample = Graphics.FromImage(tiny)) {
                                    sample.InterpolationMode = InterpolationMode.HighQualityBilinear;
                                    sample.DrawImage(source, new Rectangle(Point.Empty, tiny.Size), r, GraphicsUnit.Pixel);
                                }
                                var saved = g.Save();
                                g.InterpolationMode = InterpolationMode.NearestNeighbor;
                                g.PixelOffsetMode = PixelOffsetMode.Half;
                                g.DrawImage(tiny, r, 0, 0, tiny.Width, tiny.Height, GraphicsUnit.Pixel);
                                g.Restore(saved);
                            }
                        }
                    }
                }
            }
        }

        static Rectangle Rect(Point a, Point b)
        {
            return Rectangle.FromLTRB(Math.Min(a.X, b.X), Math.Min(a.Y, b.Y), Math.Max(a.X, b.X), Math.Max(a.Y, b.Y));
        }
        static int Clamp(int x, int low, int high) { return Math.Max(low, Math.Min(high, x)); }
        static Point Limit(Point p, Rectangle area)
        {
            return new Point(Clamp(p.X, area.Left, area.Right), Clamp(p.Y, area.Top, area.Bottom));
        }
        static Rectangle PlaceBar(Rectangle crop, Rectangle screen, Size size, int gap)
        {
            int x = Clamp(crop.Left + (crop.Width - size.Width) / 2, screen.Left, screen.Right - size.Width);
            int y = crop.Bottom + gap;
            if (y + size.Height > screen.Bottom) y = crop.Top - gap - size.Height;
            if (y < screen.Top) y = screen.Bottom - size.Height - gap;
            return new Rectangle(x, Clamp(y, screen.Top, screen.Bottom - size.Height), size.Width, size.Height);
        }

        Rectangle MonitorArea()
        {
            // Use the monitor with the largest intersection, including negative desktop origins.
            var screen = Screen.FromRectangle(RectangleToScreen(region)).Bounds;
            return RectangleToClient(screen);
        }
        void PositionBar()
        {
            if (region.Width < 4 || region.Height < 4) { bar.Hide(); return; }
            Rectangle screen = MonitorArea();
            int gap = unit / 3;
            screen.Inflate(-gap, -gap);
            int columns = Clamp((screen.Width - 12) / unit, 1, Hints.Length);
            int rows = (Hints.Length + columns - 1) / columns;
            var size = new Size(columns * unit + 12, rows * unit + 8);
            bar.Bounds = PlaceBar(region, screen, size, gap);
            using (var path = RoundRect(bar.ClientRectangle, Math.Min(unit, bar.Height - 2)))
                bar.Region = new Region(path);
            for (int i = 0; i < Hints.Length; i++)
                bar.Controls[i].Bounds = new Rectangle(6 + (i % columns) * unit, 4 + (i / columns) * unit, unit, unit);
            bar.Controls[(int)Tool.Undo].Enabled = marks.Count != 0;
            bar.Show();
            bar.Invalidate(true);
        }
        static GraphicsPath RoundRect(Rectangle r, int diameter)
        {
            var path = new GraphicsPath();
            path.AddArc(r.Left, r.Top, diameter, diameter, 180, 90);
            path.AddArc(r.Right - diameter, r.Top, diameter, diameter, 270, 90);
            path.AddArc(r.Right - diameter, r.Bottom - diameter, diameter, diameter, 0, 90);
            path.AddArc(r.Left, r.Bottom - diameter, diameter, diameter, 90, 90);
            path.CloseFigure();
            return path;
        }

        // Buttons retain their native accessibility names, hover tips and hit targets.
        sealed class IconButton : Button
        {
            public IconButton() {
                FlatStyle = FlatStyle.Flat;
                FlatAppearance.BorderSize = 0;
                BackColor = Color.White;
                FlatAppearance.MouseOverBackColor = FlatAppearance.MouseDownBackColor = Color.FromArgb(236, 242, 250);
            }
        }
        void PaintButton(Graphics g, Tool kind, Button button)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.ScaleTransform(unit / 36f, unit / 36f);
            if (kind == tool) {
                using (var fill = new SolidBrush(Color.FromArgb(225, 238, 255))) g.FillEllipse(fill, 1, 1, 34, 34);
            }
            Color color = !button.Enabled ? Color.Silver : kind == Tool.Cancel ? Color.Crimson :
                kind == tool || kind == Tool.Copy || kind == Tool.Translate ? Blue : Color.FromArgb(44, 52, 64);
            using (var pen = new Pen(color, 2))
            using (var brush = new SolidBrush(color)) {
                pen.LineJoin = LineJoin.Round;
                pen.StartCap = pen.EndCap = LineCap.Round;
                switch (kind) {
                    case Tool.Move:
                        g.DrawLines(pen, new [] { new Point(11, 8), new Point(27, 20), new Point(20, 20), new Point(23, 27), new Point(19, 29), new Point(16, 22), new Point(11, 26), new Point(11, 8) }); break;
                    case Tool.Box: g.DrawRectangle(pen, 9, 9, 18, 18); break;
                    case Tool.Oval: g.DrawEllipse(pen, 9, 9, 18, 18); break;
                    case Tool.Line: g.DrawLine(pen, 10, 26, 26, 10); break;
                    case Tool.Arrow:
                        g.DrawLine(pen, 10, 26, 26, 10); g.DrawLine(pen, 26, 10, 17, 10); g.DrawLine(pen, 26, 10, 26, 19); break;
                    case Tool.Pen:
                        g.DrawPolygon(pen, new [] { new Point(9, 27), new Point(11, 20), new Point(23, 8), new Point(28, 13), new Point(16, 25) });
                        g.DrawLine(pen, 20, 11, 25, 16); break;
                    case Tool.Mosaic:
                        g.DrawRectangle(pen, 9, 9, 18, 18);
                        for (int i = 0; i < 9; i += 2) g.FillRectangle(brush, 9 + (i % 3) * 6, 9 + (i / 3) * 6, 6, 6); break;
                    case Tool.Number: g.FillEllipse(brush, 8, 8, 20, 20); goto case Tool.Text;
                    case Tool.Translate: case Tool.Ocr: case Tool.Text:
                        using (var font = new Font("Microsoft YaHei UI", kind == Tool.Number ? 13 : 17, FontStyle.Bold, GraphicsUnit.Pixel))
                        using (var center = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center }) {
                            string caption = kind == Tool.Number ? "1" : kind == Tool.Translate ? "译" : kind == Tool.Ocr ? "识" : "A";
                            g.DrawString(caption, font, kind == Tool.Number ? Brushes.White : brush, new Rectangle(0, 0, 36, 36), center);
                        } break;
                    case Tool.Color: using (var fill = new SolidBrush(ink)) g.FillEllipse(fill, 9, 9, 18, 18); break;
                    case Tool.Undo:
                        g.DrawLines(pen, new [] { new Point(14, 9), new Point(8, 15), new Point(14, 21) });
                        g.DrawLine(pen, 8, 15, 21, 15); g.DrawArc(pen, 15, 15, 12, 12, 270, 180); g.DrawLine(pen, 21, 27, 14, 27); break;
                    case Tool.Pin:
                        g.DrawPolygon(pen, new [] { new Point(13, 9), new Point(23, 9), new Point(23, 17), new Point(27, 21), new Point(9, 21), new Point(13, 17) });
                        g.DrawLine(pen, 18, 21, 18, 29); break;
                    case Tool.Save:
                        g.DrawLine(pen, 18, 8, 18, 22); g.DrawLines(pen, new []{new Point(12,16),new Point(18,22),new Point(24,16)});
                        g.DrawLines(pen, new []{new Point(9,22),new Point(9,27),new Point(27,27),new Point(27,22)}); break;
                    case Tool.Copy:
                        g.DrawRectangle(pen, 13, 13, 14, 14); g.DrawLines(pen, new []{new Point(9,22),new Point(9,9),new Point(22,9)}); break;
                    case Tool.Cancel: g.DrawLine(pen, 10, 10, 26, 26); g.DrawLine(pen, 26, 10, 10, 26); break;
                }
            }
        }
        void PaintMarks(Graphics g)
        {
            var saved = g.Save();
            g.SetClip(region, CombineMode.Intersect);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            foreach (var mark in marks) mark.Draw(g, original, unit);
            if (draft != null) draft.Draw(g, original, unit);
            g.Restore(saved);
        }
        Bitmap Export()
        {
            // Build from the frozen image, not the overlay. Selection handles,
            // toolbars, and any nearby windows can never enter the output.
            var image = original.Clone(region, PixelFormat.Format32bppRgb);
            using (var g = Graphics.FromImage(image)) {
                g.TranslateTransform(-region.Left, -region.Top);
                PaintMarks(g);
            }
            return image;
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            var dirty = Rectangle.Intersect(e.ClipRectangle, new Rectangle(Point.Empty, original.Size));
            if (dirty.IsEmpty) return;
            g.DrawImage(original, dirty, dirty, GraphicsUnit.Pixel);
            var saved = g.Save();
            g.ExcludeClip(preview.IsEmpty ? region : preview);
            using (var shade = new SolidBrush(veil)) g.FillRectangle(shade, ClientRectangle);
            g.Restore(saved);
            if (!preview.IsEmpty) {
                using (var edge = new Pen(Blue, 2) { Alignment = PenAlignment.Inset })
                    g.DrawRectangle(edge, preview);
                int badge = preview.Top - unit < previewScreen.Top ? preview.Top + 8 : preview.Top - unit;
                LabelAt(g, preview.Width + " × " + preview.Height + " px   ·   单击选中窗口   ·   拖动框选",
                        preview.Left, badge, previewScreen);
                return;
            }
            if (region.Width < 1 || region.Height < 1) {
                Rectangle screen = RectangleToClient(Screen.FromPoint(Cursor.Position).Bounds);
                string guide = windows.Count > 0 ? "单击窗口   ·   拖动框选   ·   Esc 取消" : "拖动框选区域   ·   Esc 取消";
                LabelAt(g, guide, screen.Left + (screen.Width - (int)g.MeasureString(guide, ui).Width - 18) / 2, screen.Top + unit, screen);
                return;
            }
            PaintMarks(g);
            using (var edge = new Pen(Blue, 2)) {
                g.DrawRectangle(edge, region);
                for (int x = 0; x <= 2; x++)
                    for (int y = 0; y <= 2; y++) {
                        if (x == 1 && y == 1) continue;
                        int hx = region.Left + region.Width * x / 2, hy = region.Top + region.Height * y / 2;
                        g.FillRectangle(Brushes.White, hx - 3, hy - 3, 6, 6);
                        g.DrawRectangle(edge, hx - 3, hy - 3, 6, 6);
                    }
            }
            var area = MonitorArea();
            int badgeY = region.Top - unit;
            if (badgeY < area.Top || (bar.Visible && badgeY < bar.Bottom && region.Top > bar.Top)) badgeY = region.Top + 8;
            LabelAt(g, region.Width + "  ×  " + region.Height + " px", region.Left, badgeY, area);
        }
        void LabelAt(Graphics g, string text, int x, int y, Rectangle area)
        {
            int width = (int)g.MeasureString(text, ui).Width + 18, height = unit * 3 / 4;
            int left = Clamp(x, area.Left + 4, area.Right - width - 4);
            int top = Clamp(y, area.Top + 4, area.Bottom - height - 4);
            using (var shape = RoundRect(new Rectangle(left, top, width, height), 8))
            using (var fill = new SolidBrush(Blue)) g.FillPath(fill, shape);
            g.DrawString(text, ui, Brushes.White, left + 9, top + (height - ui.GetHeight(g)) / 2);
        }
        int HitEdge(Point p)
        {
            int pad = Math.Max(5, unit / 7);
            if (region.IsEmpty || !Rectangle.Inflate(region, pad, pad).Contains(p)) return 0;
            int x = Math.Abs(p.X - region.Left) <= pad ? LeftEdge : Math.Abs(p.X - region.Right) <= pad ? RightEdge : 0;
            int y = Math.Abs(p.Y - region.Top) <= pad ? TopEdge : Math.Abs(p.Y - region.Bottom) <= pad ? BottomEdge : 0;
            return x | y;
        }
        protected override void OnMouseDown(MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Right) {
                if (drag != Drag.None) { Capture = false; return; }
                if (typing != null) EndText(false);
                else if (tool != Tool.Move) Apply(Tool.Move);
                else Close();
                return;
            }
            if (e.Button != MouseButtons.Left || drag != Drag.None) return;
            if (typing != null) { EndText(true); return; }
            anchor = Limit(e.Location, ClientRectangle);
            PreviewAt(anchor);
            edges = HitEdge(anchor);
            beforeDrag = region;
            if (!preview.IsEmpty) drag = Drag.PickWindow;
            else if (edges != 0) drag = Drag.Resize;
            else if (!region.Contains(anchor)) {
                drag = Drag.Select;
            } else if (tool == Tool.Move) drag = Drag.Move;
            else if (tool == Tool.Text) { BeginText(); return; }
            else if (tool == Tool.Number) {
                int number = marks.FindAll(m => m.Kind == Tool.Number).Count + 1;
                marks.Add(new Mark { Kind = tool, Ink = ink, A = anchor, Caption = number.ToString() });
                PositionBar();
                Invalidate();
                return;
            } else {
                drag = Drag.Draw;
                draft = new Mark { Kind = tool, Ink = ink, A = anchor, B = anchor };
                draft.Path.Add(anchor);
            }
            Capture = true;
            bar.Hide();
        }

        static Rectangle ResizeRegion(Rectangle start, int sides, Point p)
        {
            return Rect(new Point((sides & LeftEdge) != 0 ? p.X : start.Left, (sides & TopEdge) != 0 ? p.Y : start.Top),
                        new Point((sides & RightEdge) != 0 ? p.X : start.Right, (sides & BottomEdge) != 0 ? p.Y : start.Bottom));
        }
        static bool StartsDrag(Point start, Point p, int threshold)
        {
            return Math.Abs(start.X - p.X) >= threshold || Math.Abs(start.Y - p.Y) >= threshold;
        }
        void UpdateDrag(Point mouse)
        {
            var p = Limit(mouse, ClientRectangle);
            if (drag == Drag.PickWindow) {
                if (!StartsDrag(anchor, p, Math.Max(4, unit / 10))) return;
                preview = Rectangle.Empty;
                drag = Drag.Select;
            }
            if (drag == Drag.Select) region = Rect(anchor, p);
            else if (drag == Drag.Resize) region = ResizeRegion(beforeDrag, edges, p);
            else if (drag == Drag.Move) {
                int left = Clamp(beforeDrag.Left + p.X - anchor.X, 0, ClientSize.Width - region.Width);
                int top = Clamp(beforeDrag.Top + p.Y - anchor.Y, 0, ClientSize.Height - region.Height);
                foreach (var mark in marks) mark.Offset(left - region.Left, top - region.Top);
                region.Location = new Point(left, top);
            } else if (drag == Drag.Draw) {
                p = Limit(p, region);
                if (draft.Kind == Tool.Pen && p != draft.B) draft.Path.Add(p);
                draft.B = p;
                Invalidate(region);
                return;
            }
            Invalidate();
        }
        protected override void OnMouseCaptureChanged(EventArgs e)
        {
            base.OnMouseCaptureChanged(e);
            // Alt-tab and system dialogs can take mouse capture mid-drag.
            if (Capture || drag == Drag.None || Disposing || IsDisposed) return;
            if (drag == Drag.Move) {
                foreach (var mark in marks) mark.Offset(beforeDrag.Left - region.Left, beforeDrag.Top - region.Top);
            }
            draft = null;
            drag = Drag.None;
            region = beforeDrag;
            PreviewAt(PointToClient(Cursor.Position));
            PositionBar();
            Invalidate();
        }
        protected override void OnMouseMove(MouseEventArgs e)
        {
            if (drag != Drag.None) { UpdateDrag(e.Location); return; }
            PreviewAt(e.Location);
            switch (HitEdge(e.Location)) {
                case LeftEdge: case RightEdge: Cursor = Cursors.SizeWE; break;
                case TopEdge: case BottomEdge: Cursor = Cursors.SizeNS; break;
                case LeftEdge | TopEdge: case RightEdge | BottomEdge: Cursor = Cursors.SizeNWSE; break;
                case RightEdge | TopEdge: case LeftEdge | BottomEdge: Cursor = Cursors.SizeNESW; break;
                default: Cursor = !region.Contains(e.Location) ? Cursors.Cross :
                    tool == Tool.Move ? Cursors.SizeAll : tool == Tool.Text ? Cursors.IBeam : Cursors.Cross; break;
            }
        }
        protected override void OnMouseUp(MouseEventArgs e)
        {
            if (e.Button != MouseButtons.Left || drag == Drag.None) return;
            UpdateDrag(e.Location);
            if (drag == Drag.PickWindow) {
                region = preview;
                preview = Rectangle.Empty;
            }
            if (region.Width < 4 || region.Height < 4) region = beforeDrag;
            else if (drag == Drag.Select) { marks.Clear(); tool = Tool.Move; }
            if (draft != null && (draft.Kind == Tool.Pen || draft.A != draft.B)) marks.Add(draft);
            draft = null;
            drag = Drag.None;
            Capture = false;
            PreviewAt(e.Location);
            PositionBar();
            Invalidate();
        }
        void BeginText()
        {
            int width = Math.Min(region.Width, Math.Max(140, region.Right - anchor.X));
            typing = new TextBox { ForeColor = ink, BackColor = Color.White, BorderStyle = BorderStyle.FixedSingle,
                AccessibleName = "输入标注，回车确认", Width = width, Font = new Font(ui.FontFamily, unit * .55f, FontStyle.Bold, GraphicsUnit.Pixel) };
            typing.Location = new Point(Math.Min(anchor.X, region.Right - width), Math.Min(anchor.Y, region.Bottom - typing.Height));
            Controls.Add(typing);
            typing.BringToFront();
            typing.Focus();
        }
        void EndText(bool commit)
        {
            var box = typing;
            if (box == null) return;
            typing = null;
            if (commit && !string.IsNullOrWhiteSpace(box.Text))
                marks.Add(new Mark { Kind = Tool.Text, Ink = ink, A = box.Location, Caption = box.Text });
            var font = box.Font;
            box.Dispose();
            font.Dispose();
            Focus();
            PositionBar();
            Invalidate();
        }

        protected override bool ProcessCmdKey(ref Message msg, Keys key)
        {
            if (typing != null) {
                if (key == Keys.Enter || key == Keys.Escape) { EndText(key == Keys.Enter); return true; }
                return base.ProcessCmdKey(ref msg, key);
            }
            if (key == Keys.Escape) { Close(); return true; }
            if (drag != Drag.None || region.IsEmpty) return base.ProcessCmdKey(ref msg, key);
            if (key == Keys.Enter || key == (Keys.Control | Keys.C)) Apply(Tool.Copy);
            else if (key == (Keys.Control | Keys.S)) Apply(Tool.Save);
            else if (key == (Keys.Control | Keys.Z)) Apply(Tool.Undo);
            else if (key == Keys.Space) Apply(Tool.Move);
            else return base.ProcessCmdKey(ref msg, key);
            return true;
        }
        void Apply(Tool action)
        {
            if (action == Tool.Cancel) { Close(); return; }
            EndText(true);
            if (action <= Tool.Number) tool = action;
            else if (action == Tool.Undo) {
                if (marks.Count > 0) marks.RemoveAt(marks.Count - 1);
            } else if (action == Tool.Color) {
                using (var picker = new ColorDialog { Color = ink, FullOpen = true })
                    if (picker.ShowDialog(this) == DialogResult.OK) ink = picker.Color;
            } else {
                try {
                    using (var picture = Export()) {
                        if (action == Tool.Ocr || action == Tool.Translate) {
                            using (var reader = new Reader(picture, scripts, node, action == Tool.Translate))
                                reader.ShowDialog(this);
                            return;
                        }
                        if (action == Tool.Save && !SavePicture(this, picture)) return;
                        if (action == Tool.Copy) Clipboard.SetImage(picture);
                        if (action == Tool.Pin) PinPicture(picture, PointToScreen(region.Location));
                    }
                    Close();
                    return;
                }
                catch {
                    MessageBox.Show(this, "操作未完成。请检查文件路径或剪贴板后重试，已保留当前选区。", Text);
                }
            }
            PositionBar();
            Invalidate();
        }
        static bool SavePicture(Form owner, Bitmap picture)
        {
            using (var file = new SaveFileDialog { Filter = "PNG 图片|*.png", DefaultExt = "png",
                FileName = "AIYOUcodex-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".png" }) {
                if (file.ShowDialog(owner) != DialogResult.OK) return false;
                picture.Save(file.FileName, ImageFormat.Png);
                return true;
            }
        }
        static void PinPicture(Bitmap image, Point origin)
        {
            var snapshot = (Bitmap)image.Clone();
            var pin = new Form { FormBorderStyle = FormBorderStyle.None, StartPosition = FormStartPosition.Manual,
                Text = "AIYOUcodex 贴图", Location = origin, ClientSize = image.Size, TopMost = true, ShowInTaskbar = false,
                BackgroundImage = snapshot, BackgroundImageLayout = ImageLayout.None, Cursor = Cursors.SizeAll };
            var context = new ContextMenuStrip();
            pin.ContextMenuStrip = context;
            context.Items.Add("复制图片", null, delegate {
                try { Clipboard.SetImage(snapshot); } catch { MessageBox.Show(pin, "剪贴板暂时不可用。"); }
            });
            context.Items.Add("另存为", null, delegate {
                try { SavePicture(pin, snapshot); } catch { MessageBox.Show(pin, "无法保存图片。"); }
            });
            context.Items.Add("关闭贴图", null, delegate { pin.Close(); });
            var start = Point.Empty;
            pin.MouseDown += (s, e) => start = e.Location;
            pin.MouseMove += (s, e) => { if (e.Button == MouseButtons.Left)
                pin.Location = new Point(pin.Left + e.X - start.X, pin.Top + e.Y - start.Y); };
            pin.DoubleClick += delegate { pin.Close(); };
            pin.KeyDown += (s, e) => { if (e.KeyCode == Keys.Escape) pin.Close(); };
            pin.FormClosed += delegate { context.Dispose(); snapshot.Dispose(); };
            pin.Show();
        }
        sealed class Reader : Form
        {
            readonly TextBox source, result;
            readonly Label status;
            readonly ComboBox target;
            readonly Button translate, copySource, copyResult;
            readonly string scripts, node;
            CancellationTokenSource request;

            public Reader(Bitmap crop, string scripts, string node, bool autoTranslate)
            {
                this.scripts = scripts;
                this.node = node;
                Text = "AIYOUcodex · 文字识别与翻译";
                StartPosition = FormStartPosition.Manual;
                AutoScaleMode = AutoScaleMode.Dpi;
                FormBorderStyle = FormBorderStyle.SizableToolWindow;
                TopMost = true;
                ShowInTaskbar = false;
                BackColor = Color.White;
                KeyPreview = true;
                var area = Screen.FromPoint(Cursor.Position).WorkingArea;
                int width = Math.Min(570, area.Width - 12), height = Math.Min(510, area.Height - 12);
                MinimumSize = new Size(Math.Min(430, width), Math.Min(300, height));
                Bounds = new Rectangle(area.Left + (area.Width - width) / 2, area.Top + (area.Height - height) / 2, width, height);
                var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 6, Padding = new Padding(12) };
                layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
                foreach (int row in new [] { 0, 50, 0, 50, 0, 0 })
                    layout.RowStyles.Add(row > 0 ? new RowStyle(SizeType.Percent, row) : new RowStyle(SizeType.AutoSize));
                source = new TextBox { AccessibleName = "识别原文", MaxLength = 65536, Multiline = true, AcceptsReturn = true,
                    ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill };
                result = new TextBox { AccessibleName = "翻译结果", Multiline = true, ReadOnly = true, BackColor = Color.WhiteSmoke,
                    ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill };
                target = new ComboBox { AccessibleName = "目标语言", Width = 112, DropDownStyle = ComboBoxStyle.DropDownList, Margin = new Padding(3, 7, 6, 3) };
                target.Items.AddRange(new [] { "自动 · 中英互译", "简体中文", "English" });
                target.SelectedIndex = 0;
                translate = new Button { Text = "翻译", AutoSize = true, BackColor = Blue, ForeColor = Color.White, FlatStyle = FlatStyle.Flat };
                copySource = new Button { Text = "复制原文", AutoSize = true };
                copyResult = new Button { Text = "复制译文", AutoSize = true, BackColor = Blue, ForeColor = Color.White, FlatStyle = FlatStyle.Flat };
                var close = new Button { Text = "返回标注", AutoSize = true, DialogResult = DialogResult.Cancel };
                var actions = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoSize = true };
                actions.Controls.AddRange(new Control[] { target, translate, copySource });
                var footer = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoSize = true, FlowDirection = FlowDirection.RightToLeft };
                footer.Controls.AddRange(new Control[] { copyResult, close });
                status = new Label { ForeColor = Color.FromArgb(58, 84, 120), AutoSize = true, Dock = DockStyle.Fill,
                    Text = "正在使用 Windows 识别选区文字…", Margin = new Padding(3, 6, 3, 6) };
                layout.Controls.Add(new Label { Text = "原文 · 可校正后再翻译", AutoSize = true }, 0, 0);
                layout.Controls.Add(source, 0, 1);
                layout.Controls.Add(actions, 0, 2);
                layout.Controls.Add(result, 0, 3);
                layout.Controls.Add(status, 0, 4);
                layout.Controls.Add(footer, 0, 5);
                Controls.Add(layout);
                CancelButton = close;
                copySource.Click += delegate { Copy(source.Text, "已复制原文"); };
                copyResult.Click += delegate { Copy(result.Text, "已复制译文"); };
                translate.Click += delegate { StartTranslation(); };
                source.TextChanged += delegate { InvalidateTranslation(); };
                target.SelectedIndexChanged += delegate { InvalidateTranslation(); };
                FormClosing += delegate { if (request != null) request.Cancel(); };
                Busy(true);
                Shown += delegate {
                    // The worker owns its private copy, even if the result window closes.
                    var image = (Bitmap)crop.Clone();
                    string shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
                    string args = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" +
                        Path.Combine(scripts, "ScreenshotOcr.ps1") + "\"";
                    StartWorker(shell, args, delegate {
                        using (image)
                        using (var bytes = new MemoryStream()) {
                            // Windows OCR has a maximum supported image dimension.
                            double scale = Math.Min(1, 4000.0 / Math.Max(image.Width, image.Height));
                            if (scale < 1) {
                                using (var reduced = new Bitmap(image, Math.Max(1, (int)(image.Width * scale)), Math.Max(1, (int)(image.Height * scale))))
                                    reduced.Save(bytes, ImageFormat.Png);
                            } else image.Save(bytes, ImageFormat.Png);
                            return bytes.ToArray();
                        }
                    }, true, autoTranslate);
                };
            }
            void Busy(bool value)
            {
                source.ReadOnly = value;
                target.Enabled = !value;
                copySource.Enabled = !string.IsNullOrWhiteSpace(source.Text);
                copyResult.Enabled = !string.IsNullOrWhiteSpace(result.Text);
                translate.Enabled = !value && copySource.Enabled;
            }
            void InvalidateTranslation()
            {
                result.Clear();
                status.Text = "仅在本机处理选区文字";
                Busy(request != null);
            }
            void Copy(string text, string message)
            {
                try { Clipboard.SetText(text, TextDataFormat.UnicodeText); status.Text = message; }
                catch { status.Text = "剪贴板暂不可用，请稍后重试。"; }
            }
            void StartTranslation()
            {
                if (request != null || string.IsNullOrWhiteSpace(source.Text)) return;
                var script = Path.GetFullPath(Path.Combine(scripts, "..", "scripts", "screenshot-translate.mjs"));
                if (string.IsNullOrEmpty(node) || !File.Exists(node) || !File.Exists(script)) {
                    status.Text = "翻译组件未安装，请在 AIYOUcodex 中检查截屏设置。";
                    return;
                }
                string code = new [] { "auto", "zh", "en" }[target.SelectedIndex];
                string text = source.Text;
                if (Encoding.UTF8.GetByteCount(text) > 65536) {
                    status.Text = "文字过长，请分段翻译。";
                    return;
                }
                result.Clear();
                status.Text = "正在使用本地模型翻译…";
                StartWorker(node, "\"" + script + "\" --target " + code, () => Encoding.UTF8.GetBytes(text), false, false);
            }
            void StartWorker(string program, string args, Func<byte[]> input, bool ocr, bool autoTranslate)
            {
                var current = new CancellationTokenSource();
                request = current;
                Busy(true);
                current.CancelAfter(ocr ? 45000 : 120000);
                Task.Run(delegate {
                    string text = "", error = "";
                    try {
                        byte[] bytes = input();
                        current.Token.ThrowIfCancellationRequested();
                        var info = new ProcessStartInfo(program, args) {
                            UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true,
                            RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8,
                            RedirectStandardError = true, StandardErrorEncoding = Encoding.UTF8
                        };
                        using (var process = Process.Start(info))
                        using (current.Token.Register(delegate { try { if (!process.HasExited) process.Kill(); } catch { } })) {
                            var output = process.StandardOutput.ReadToEndAsync();
                            var diagnostics = process.StandardError.ReadToEndAsync();
                            using (var stdin = process.StandardInput.BaseStream) {
                                stdin.Write(bytes, 0, bytes.Length);
                                stdin.Flush();
                            }
                            process.WaitForExit();
                            Task.WaitAll(output, diagnostics);
                            current.Token.ThrowIfCancellationRequested();
                            var response = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(output.Result);
                            if (true.Equals(response["ok"])) text = (string)response["text"];
                            else error = (string)response["error"];
                        }
                    } catch {
                        error = current.IsCancellationRequested ? "处理超时，请缩小选区后重试。" :
                            ocr ? "无法识别。请检查 Windows 文字识别语言包。" : "离线翻译失败，请在截屏设置中检查模型。";
                    }
                    try {
                        BeginInvoke((Action)delegate {
                            current.Dispose();
                            if (request != current || IsDisposed) return;
                            request = null;
                            text = (text ?? "").Replace("\r\n", "\n").Replace("\n", Environment.NewLine);
                            if (ocr) source.Text = text;
                            else result.Text = text;
                            Busy(false);
                            if (!string.IsNullOrWhiteSpace(error)) status.Text = error;
                            else if (string.IsNullOrWhiteSpace(text)) status.Text = ocr ? "未识别到文字，可手动输入或重新框选。" : "未返回译文，请重试。";
                            else if (ocr && autoTranslate) StartTranslation();
                            else status.Text = ocr ? "识别完成，可校正原文后翻译。" : "已完成本地翻译";
                        });
                    } catch (InvalidOperationException) { current.Dispose(); }
                });
            }
        }

        // The installer exercises geometry and composition without capturing
        // pixels, opening a window or touching the user's clipboard.
        public static void SelfTest()
        {
            TestWindowSelection();
            var box = new Rectangle(20, 30, 100, 80);
            if (ResizeRegion(box, LeftEdge | BottomEdge, new Point(10, 140)) != new Rectangle(10, 30, 110, 110))
                throw new InvalidOperationException("Invalid region resize.");
            var screen = new Rectangle(-1280, 0, 1280, 720);
            foreach (var area in new [] { screen, new Rectangle(-80, 600, 80, 120), new Rectangle(-1270, 0, 30, 20) })
                if (!screen.Contains(PlaceBar(area, screen, new Size(680, 48), 8)))
                    throw new InvalidOperationException("Toolbar outside monitor.");
            using (var image = new Bitmap(120, 90)) {
                using (var canvas = Graphics.FromImage(image)) {
                    canvas.Clear(Color.White);
                    var mark = new Mark { A = new Point(10, 14), B = new Point(80, 56), Ink = Color.Red, Kind = Tool.Box };
                    mark.Offset(4, 3);
                    mark.Draw(canvas, image, 36);
                }
                if (image.GetPixel(14, 33).ToArgb() != Color.Red.ToArgb() || image.GetPixel(30, 33).ToArgb() != Color.White.ToArgb())
                    throw new InvalidOperationException("Annotation not rendered.");
            }
        }
        static void TestWindowSelection()
        {
            var desktop = new Rectangle(-1920, -300, 4480, 1740);
            Rectangle back = LocalBounds(desktop, new Rectangle(-2100, -500, 3000, 1000));
            Rectangle front = LocalBounds(desktop, new Rectangle(-1100, -100, 800, 600));
            var frames = new List<WindowFrame> {
                new WindowFrame(new Rectangle(1610, 230, 160, 100), front), // menu extending past the owner
                new WindowFrame(front, front), new WindowFrame(back, back)
            };
            if (back != new Rectangle(0, 0, 2820, 800) || front != new Rectangle(820, 200, 800, 600) ||
                WindowAt(frames, new Point(900, 201)) != front || WindowAt(frames, new Point(1700, 240)) != front ||
                WindowAt(frames, new Point(70, 70)) != back || !WindowAt(frames, new Point(3000, 790)).IsEmpty ||
                StartsDrag(new Point(21, 34), new Point(23, 35), 4) || !StartsDrag(new Point(21, 34), new Point(17, 34), 4))
                throw new InvalidOperationException("Invalid window hit testing or selection threshold.");
        }
    }
}
