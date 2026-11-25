using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

namespace AbyssCode
{
    public enum EditorTool { Select, Pan, Brush, Rect, Fill, Picker, Erase }

    /// <summary>引擎视口：绘制瓦片地图与场景对象，处理选择、拖拽、缩放与瓦片绘制。</summary>
    public sealed class EngineViewport : Control
    {
        private EngineStore store;
        private string sceneId;
        private string selectedId;
        private bool menuMode;
        private EditorTheme theme = EditorTheme.For("Dark");
        private double cameraX, cameraY, scale = 1;
        private EditorTool tool = EditorTool.Select;
        private char paintChar = '#';
        private bool showGrid = true;
        private bool snap = true;
        private int snapSize = 16;

        private bool panning;
        private Point panStart;
        private double panOriginX, panOriginY;
        private bool dragging;
        private bool resizing;
        private Point dragStart;
        private double dragNodeX, dragNodeY, dragNodeW, dragNodeH;
        private double dragOffsetX, dragOffsetY;
        private List<string> strokeRows;
        private bool strokeActive;
        private Point strokeStart;
        private char strokeChar;
        private Point hoverCell = new Point(-1, -1);

        public event EventHandler SelectionChanged;
        public event EventHandler DocumentChanged;
        public event EventHandler StatusChanged;

        public EngineViewport()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            AllowDrop = true;
            TabStop = true;
            BackColor = theme.Background;
        }

        public EditorTool Tool
        {
            get { return tool; }
            set { tool = value; Cursor = value == EditorTool.Pan ? Cursors.Hand : value == EditorTool.Select ? Cursors.Default : Cursors.Cross; Invalidate(); StatusChanged(this, EventArgs.Empty); }
        }

        public char PaintChar { get { return paintChar; } set { paintChar = value; } }
        public bool ShowGrid { get { return showGrid; } set { showGrid = value; Invalidate(); } }
        public bool Snap { get { return snap; } set { snap = value; } }
        public int SnapSize { get { return snapSize; } set { snapSize = value; } }
        public double Zoom { get { return scale; } }
        public string SelectedId { get { return selectedId; } }
        public string SceneId { get { return sceneId; } }
        public bool IsMenu { get { return menuMode; } }
        public Point HoverCell { get { return hoverCell; } }

        public void Attach(EngineStore engineStore, string id)
        {
            store = engineStore;
            sceneId = id;
            menuMode = false;
            selectedId = null;
            Fit();
            Invalidate();
            RaiseSelection();
        }

        public void AttachMenu(EngineStore engineStore)
        {
            store = engineStore;
            sceneId = null;
            menuMode = true;
            selectedId = null;
            Fit();
            Invalidate();
            RaiseSelection();
        }

        public void SetTheme(EditorTheme value) { theme = value; BackColor = theme.Background; Invalidate(); }

        public void Select(string id)
        {
            if (selectedId == id) return;
            selectedId = id;
            Invalidate();
            RaiseSelection();
        }

        private void RaiseSelection() { if (SelectionChanged != null) SelectionChanged(this, EventArgs.Empty); }
        private void RaiseChanged() { if (DocumentChanged != null) DocumentChanged(this, EventArgs.Empty); }

        public Dictionary<string, object> Project { get { return store == null ? null : store.Project; } }

        public Dictionary<string, object> Scene()
        {
            if (store == null) return null;
            if (menuMode)
            {
                var menu = EngineModel.AsObject(store.Project.ContainsKey("menu") ? store.Project["menu"] : null);
                if (menu == null) return null;
                return new Dictionary<string, object> { { "nodes", menu["nodes"] } };
            }
            var scenes = EngineModel.AsArray(store.Project["scenes"]);
            if (scenes == null) return null;
            foreach (var item in scenes)
            {
                var scene = item as Dictionary<string, object>;
                if (scene != null && Equals(EngineModel.AsString(scene, "id"), sceneId)) return scene;
            }
            return null;
        }

        public Dictionary<string, object> SelectedNode()
        {
            var scene = Scene();
            return scene == null || selectedId == null ? null : EngineModel.ById(scene, selectedId);
        }

        private TileGrid Grid()
        {
            if (menuMode) return new TileGrid(null);
            var scene = Scene();
            if (scene == null) return new TileGrid(null);
            var baseObj = EngineModel.AsObject(scene["base"]);
            return new TileGrid(baseObj == null ? null : EngineModel.AsArray(baseObj["tiles"]));
        }

        /// <summary>在场景上执行一次可撤销修改。</summary>
        public bool Mutate(Action<Dictionary<string, object>> mutator)
        {
            if (store == null) return false;
            bool changed = false;
            try
            {
                changed = store.Commit(delegate(Dictionary<string, object> project)
                {
                    if (menuMode)
                    {
                        var menu = EngineModel.AsObject(project.ContainsKey("menu") ? project["menu"] : null);
                        if (menu == null) throw new EngineValidationException("主菜单尚未初始化");
                        mutator(new Dictionary<string, object> { { "nodes", menu["nodes"] } });
                        return;
                    }
                    var scenes = EngineModel.AsArray(project["scenes"]);
                    foreach (var item in scenes)
                    {
                        var scene = item as Dictionary<string, object>;
                        if (scene != null && Equals(EngineModel.AsString(scene, "id"), sceneId)) { mutator(scene); return; }
                    }
                    throw new EngineValidationException("场景不存在：" + sceneId);
                });
            }
            catch (EngineValidationException error)
            {
                MessageBox.Show(this, error.Message, "操作被拒绝", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return false;
            }
            if (changed) { Invalidate(); RaiseChanged(); }
            return changed;
        }

        internal int HitTestGridRows() { return Grid().Height; }

        internal void PaintCellForTest(int x, int y)
        {
            var grid = Grid();
            SetTiles(grid.Set(x, y, paintChar));
        }

        public void SetTiles(List<string> rows)
        {
            Mutate(delegate(Dictionary<string, object> scene)
            {
                EngineModel.AsObject(scene["base"])["tiles"] = new List<object>(rows.ToArray());
            });
        }

        public string AddNode(string type, string kind, double x, double y)
        {
            if (menuMode) return null;
            var node = EngineModel.CreateNode(type, x, y, kind);
            if (!Mutate(delegate(Dictionary<string, object> scene) { EngineModel.AsArray(scene["nodes"]).Add(node); })) return null;
            Select(EngineModel.AsString(node, "id"));
            return selectedId;
        }

        public void DeleteSelection()
        {
            if (menuMode) return;
            var node = SelectedNode();
            if (node == null) return;
            if (EngineModel.IsBool(node, "locked") && (bool)node["locked"]) { MessageBox.Show(this, "对象已锁定，先解锁再删除。", "无法删除"); return; }
            string type = EngineModel.AsString(node, "type");
            if (type == "anchor") { MessageBox.Show(this, "出生、出口与入场锚点是场景必需对象，不能删除。", "无法删除"); return; }
            var data = EngineModel.AsObject(node["data"]);
            if (type == "marker" && data != null && data.ContainsKey("persistent") && data["persistent"] is bool && (bool)data["persistent"])
            { MessageBox.Show(this, "游戏原始标记受保护，不能删除。", "无法删除"); return; }
            Mutate(delegate(Dictionary<string, object> scene)
            {
                var nodes = EngineModel.AsArray(scene["nodes"]);
                for (int i = nodes.Count - 1; i >= 0; i--)
                {
                    var n = nodes[i] as Dictionary<string, object>;
                    if (n != null && Equals(EngineModel.AsString(n, "id"), selectedId)) nodes.RemoveAt(i);
                }
            });
            selectedId = null;
            RaiseSelection();
        }

        public void DuplicateSelection()
        {
            if (menuMode) return;
            var node = SelectedNode();
            if (node == null) return;
            var copy = (Dictionary<string, object>)EngineModel.Clone(node);
            copy["id"] = EngineModel.Uid();
            copy["name"] = EngineModel.AsString(node, "name") + " 副本";
            copy["x"] = EngineModel.Num(node, "x") + 32;
            copy["y"] = EngineModel.Num(node, "y") + 32;
            var data = EngineModel.AsObject(copy["data"]);
            if (EngineModel.AsString(copy, "type") == "marker")
            {
                string key = EngineModel.AsString(data, "key") + "-copy";
                data["key"] = key;
                data["persistent"] = false;
            }
            if (EngineModel.AsString(copy, "type") == "anchor") return;
            if (!Mutate(delegate(Dictionary<string, object> scene) { EngineModel.AsArray(scene["nodes"]).Add(copy); })) return;
            Select(EngineModel.AsString(copy, "id"));
        }

        public void MoveSelection(double dx, double dy)
        {
            var node = SelectedNode();
            if (node == null) return;
            Mutate(delegate(Dictionary<string, object> scene)
            {
                var target = EngineModel.ById(scene, selectedId);
                target["x"] = EngineModel.Num(target, "x") + dx;
                target["y"] = EngineModel.Num(target, "y") + dy;
            });
        }

        #region Camera
        public void Fit()
        {
            var grid = Grid();
            if ((!menuMode && (grid.Width == 0 || grid.Height == 0)) || Width < 10 || Height < 10) return;
            double worldW = menuMode ? 960 : grid.Width * (double)TileGrid.Cell;
            double worldH = menuMode ? 540 : grid.Height * (double)TileGrid.Cell;
            double zoomX = (ClientSize.Width - 40) / worldW, zoomY = (ClientSize.Height - 40) / worldH;
            scale = Math.Max(0.1, Math.Min(3.0, Math.Min(zoomX, zoomY)));
            cameraX = (ClientSize.Width - worldW * scale) / 2.0;
            cameraY = (ClientSize.Height - worldH * scale) / 2.0;
            Invalidate();
            StatusChanged(this, EventArgs.Empty);
        }

        public void CenterOnSelection()
        {
            var node = SelectedNode();
            var scene = Scene();
            if (node == null || scene == null) return;
            var p = EngineModel.Point(scene, node, null);
            cameraX = Width / 2.0 - p["x"] * scale;
            cameraY = Height / 2.0 - p["y"] * scale;
            Invalidate();
            StatusChanged(this, EventArgs.Empty);
        }

        public void ZoomTo(double value)
        {
            ZoomBy(value / Math.Max(0.0001, scale), new Point(Width / 2, Height / 2));
        }

        public void ZoomBy(double factor, Point anchor)
        {
            double next = Math.Max(0.1, Math.Min(6.0, scale * factor));
            if (Math.Abs(next - scale) < 0.0001) return;
            double wx = (anchor.X - cameraX) / scale, wy = (anchor.Y - cameraY) / scale;
            scale = next;
            cameraX = anchor.X - wx * scale;
            cameraY = anchor.Y - wy * scale;
            Invalidate();
            StatusChanged(this, EventArgs.Empty);
        }

        public PointF ToScreen(double x, double y) { return new PointF((float)(x * scale + cameraX), (float)(y * scale + cameraY)); }
        public PointF ToScreen(double x, double y, double zx, double zy) { return new PointF((float)(x * zx + cameraX), (float)(y * zy + cameraY)); }

        public PointF ToWorld(Point p) { return new PointF((float)((p.X - cameraX) / scale), (float)((p.Y - cameraY) / scale)); }
        public Point CellAt(Point p) { var w = ToWorld(p); return new Point((int)Math.Floor(w.X / TileGrid.Cell), (int)Math.Floor(w.Y / TileGrid.Cell)); }
        #endregion

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            g.SmoothingMode = SmoothingMode.None;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
            g.Clear(theme.Background);
            var grid = Grid();
            if (menuMode) DrawMenuCanvas(g);
            else DrawTiles(g, grid);
            DrawRuntimeFrame(g, grid);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            DrawNodes(g);
            g.SmoothingMode = SmoothingMode.None;
            DrawSelection(g);
        }

        private static int Round(double value) { return (int)Math.Round(value); }

        private static int Hash(int x, int y)
        {
            unchecked
            {
                int h = x * 73856093 ^ y * 19349663;
                return (h & 0x7fffffff);
            }
        }

        private Rectangle CellRect(int x, int y)
        {
            int left = Round(ToScreen(x * TileGrid.Cell, 0).X);
            int top = Round(ToScreen(0, y * TileGrid.Cell).Y);
            int right = Round(ToScreen((x + 1) * TileGrid.Cell, 0).X);
            int bottom = Round(ToScreen(0, (y + 1) * TileGrid.Cell).Y);
            if (right <= left) right = left + 1;
            if (bottom <= top) bottom = top + 1;
            return Rectangle.FromLTRB(left, top, right, bottom);
        }

        private char VisibleChar(TileGrid grid, int x, int y)
        {
            if (strokeActive && strokeRows != null && y < strokeRows.Count && x < strokeRows[y].Length) return strokeRows[y][x];
            return grid.At(x, y);
        }

        private static readonly Color[] RoomTints =
        {
            Color.FromArgb(56, 92, 104), Color.FromArgb(96, 84, 60), Color.FromArgb(60, 84, 96),
            Color.FromArgb(84, 68, 92), Color.FromArgb(70, 92, 72), Color.FromArgb(96, 72, 68)
        };

        private void DrawTiles(Graphics g, TileGrid grid)
        {
            if (grid.Width == 0) return;
            bool dark = theme.Background.GetBrightness() < 0.5f;
            Color gridColor = Color.FromArgb(dark ? 30 : 26, theme.Border);
            for (int y = 0; y < grid.Height; y++)
            {
                for (int x = 0; x < grid.Width; x++)
                {
                    Rectangle rect = CellRect(x, y);
                    if (rect.Right < 0 || rect.Bottom < 0 || rect.Left > Width || rect.Top > Height) continue;
                    char c = VisibleChar(grid, x, y);
                    Color baseColor = TileGrid.CellColor(c, dark);
                    using (var brush = new SolidBrush(baseColor)) g.FillRectangle(brush, rect);

                    if (TileGrid.IsRegion(c))
                    {
                        Color tint = RoomTints[(c - 'A') % RoomTints.Length];
                        using (var brush = new SolidBrush(Color.FromArgb(dark ? 58 : 42, tint))) g.FillRectangle(brush, rect);
                    }

                    if (TileGrid.IsWall(c))
                    {
                        int band = Math.Max(1, rect.Height / 7);
                        if (rect.Height > 5 && rect.Width > 5)
                        {
                            using (var light = new SolidBrush(ControlPaint.Light(baseColor, 0.22f)))
                                g.FillRectangle(light, rect.Left, rect.Top, rect.Width, band);
                            using (var shade = new SolidBrush(ControlPaint.Dark(baseColor, 0.26f)))
                                g.FillRectangle(shade, rect.Left, rect.Bottom - band, rect.Width, band);
                        }
                        if (rect.Width >= 16 && rect.Height >= 16)
                        {
                            using (var pen = new Pen(Color.FromArgb(dark ? 46 : 32, dark ? Color.Black : Color.White)))
                            {
                                g.DrawLine(pen, rect.Left, rect.Top + rect.Height / 2, rect.Right, rect.Top + rect.Height / 2);
                                int offset = ((x + y) & 1) == 0 ? rect.Width / 2 : rect.Width / 3;
                                g.DrawLine(pen, rect.Left + offset, rect.Top, rect.Left + offset, rect.Top + rect.Height / 2);
                            }
                        }
                    }
                    else if (TileGrid.IsVoid(c))
                    {
                        if (rect.Width >= 10 && rect.Height >= 10)
                            using (var dot = new SolidBrush(Color.FromArgb(dark ? 60 : 40, theme.Muted)))
                                g.FillRectangle(dot, rect.Left + rect.Width / 2 - 1, rect.Top + rect.Height / 2 - 1, 2, 2);
                    }
                    else
                    {
                        int hash = Hash(x, y);
                        if (rect.Width >= 12 && rect.Height >= 12 && hash % 11 == 0)
                            using (var speck = new SolidBrush(Color.FromArgb(dark ? 26 : 22, dark ? Color.White : Color.Black)))
                                g.FillRectangle(speck, rect.Left + 3 + hash % Math.Max(2, rect.Width - 7), rect.Top + 3 + (hash >> 5) % Math.Max(2, rect.Height - 7), 2, 2);
                        if (rect.Width >= 22 && hash % 17 == 0)
                            using (var seam = new Pen(Color.FromArgb(dark ? 22 : 16, dark ? Color.Black : Color.White)))
                                g.DrawLine(seam, rect.Left + 2, rect.Bottom - 3, rect.Right - 2, rect.Bottom - 3);
                    }

                    if (hoverCell.X == x && hoverCell.Y == y && (tool == EditorTool.Brush || tool == EditorTool.Rect || tool == EditorTool.Fill || tool == EditorTool.Erase))
                        using (var brush = new SolidBrush(Color.FromArgb(48, theme.Accent))) g.FillRectangle(brush, rect);
                }
            }

            if (showGrid && scale >= 0.35)
            {
                using (var pen = new Pen(gridColor))
                {
                    for (int x = 0; x <= grid.Width; x++)
                    {
                        int px = CellRect(x == grid.Width ? x - 1 : x, 0).Left + (x == grid.Width ? CellRect(x - 1, 0).Width : 0);
                        g.DrawLine(pen, px, CellRect(0, 0).Top, px, CellRect(0, grid.Height - 1).Bottom);
                    }
                    for (int y = 0; y <= grid.Height; y++)
                    {
                        int py = CellRect(0, y == grid.Height ? y - 1 : y).Top + (y == grid.Height ? CellRect(0, y - 1).Height : 0);
                        g.DrawLine(pen, CellRect(0, 0).Left, py, CellRect(grid.Width - 1, 0).Right, py);
                    }
                }
            }

            DrawRoomLabels(g, grid);
            DrawMapInfo(g, grid);
        }

        private void DrawRoomLabels(Graphics g, TileGrid grid)
        {
            if (scale < 0.42) return;
            var scene = Scene();
            var rooms = scene == null ? null : EngineModel.AsObject(EngineModel.AsObject(scene.ContainsKey("base") ? scene["base"] : null)["rooms"]);
            using (var font = new Font("Microsoft YaHei UI", 8f))
            {
                var seen = new HashSet<char>();
                for (int y = 0; y < grid.Height; y++)
                {
                    for (int x = 0; x < grid.Width; x++)
                    {
                        char c = grid.At(x, y);
                        if (!TileGrid.IsRegion(c) || !seen.Add(c)) continue;
                        string name = rooms == null ? null : EngineModel.AsString(rooms, c.ToString());
                        string text = (name ?? c.ToString()) + " · " + c;
                        Rectangle cell = CellRect(x, y);
                        Size size = TextRenderer.MeasureText(text, font);
                        var pill = new Rectangle(cell.Left + 3, cell.Top + 3, size.Width + 8, size.Height + 2);
                        using (var back = new SolidBrush(Color.FromArgb(150, theme.Surface))) g.FillRectangle(back, pill);
                        using (var pen = new Pen(Color.FromArgb(70, theme.Border))) g.DrawRectangle(pen, pill);
                        TextRenderer.DrawText(g, text, font, new Point(pill.Left + 4, pill.Top + 1), theme.Foreground);
                    }
                }
            }
        }

        private void DrawMapInfo(Graphics g, TileGrid grid)
        {
            if (grid.Width == 0) return;
            Rectangle last = CellRect(grid.Width - 1, grid.Height - 1);
            string info = grid.Width + " × " + grid.Height + " 格 · " + (grid.Width * 32) + " × " + (grid.Height * 32) + " px";
            using (var font = new Font("Consolas", 8f))
                TextRenderer.DrawText(g, info, font, new Point(last.Left - 260, last.Bottom + 6), theme.Muted);
        }

        private void DrawMenuCanvas(Graphics g)
        {
            PointF topLeft = ToScreen(0, 0), bottomRight = ToScreen(960, 540);
            var canvas = new RectangleF(topLeft.X, topLeft.Y, bottomRight.X - topLeft.X, bottomRight.Y - topLeft.Y);
            using (var brush = new LinearGradientBrush(canvas, Color.FromArgb(22, 30, 45), Color.FromArgb(7, 10, 17), LinearGradientMode.Vertical))
                g.FillRectangle(brush, canvas);
            using (var brush = new SolidBrush(Color.FromArgb(225, 11, 15, 24)))
                g.FillRectangle(brush, new RectangleF(topLeft.X + 200 * (float)scale, topLeft.Y + 32 * (float)scale, 560 * (float)scale, 476 * (float)scale));
            using (var pen = new Pen(Color.FromArgb(110, theme.Accent), 1))
                g.DrawRectangle(pen, topLeft.X + 200 * (float)scale, topLeft.Y + 32 * (float)scale, 560 * (float)scale, 476 * (float)scale);
            if (scale >= 0.35)
            {
                using (var font = new Font("Microsoft YaHei UI", 15f, FontStyle.Bold))
                using (var brush = new SolidBrush(theme.Accent))
                    g.DrawString("深渊回响", font, brush, topLeft.X + 384 * (float)scale, topLeft.Y + 90 * (float)scale);
            }
        }

        private void DrawRuntimeFrame(Graphics g, TileGrid grid)
        {
            int left = Round(ToScreen(0, 0).X), top = Round(ToScreen(0, 0).Y);
            int right = Round(ToScreen(960, 540).X), bottom = Round(ToScreen(960, 540).Y);
            var rect = Rectangle.FromLTRB(left, top, Math.Max(left + 1, right), Math.Max(top + 1, bottom));
            using (var pen = new Pen(Color.FromArgb(120, theme.Accent)) { DashStyle = DashStyle.Dash, Width = 1 })
                g.DrawRectangle(pen, rect);
            if (scale >= 0.4)
            {
                using (var font = new Font("Consolas", 8f))
                {
                    string text = menuMode ? "MENU CANVAS 960x540" : "GAME VIEW 960x540";
                    Size size = TextRenderer.MeasureText(text, font);
                    var pill = new Rectangle(rect.Left, rect.Top - size.Height - 4, size.Width + 8, size.Height + 2);
                    using (var back = new SolidBrush(Color.FromArgb(170, theme.Surface))) g.FillRectangle(back, pill);
                    TextRenderer.DrawText(g, text, font, new Point(pill.Left + 4, pill.Top + 1), theme.Accent);
                }
            }
        }

        private HashSet<string> anchoredMarkers = new HashSet<string>(StringComparer.Ordinal);

        private void DrawNodes(Graphics g)
        {
            var scene = Scene();
            if (scene == null) return;
            var nodes = new List<Dictionary<string, object>>(EngineModel.Nodes(scene));
            anchoredMarkers.Clear();
            foreach (var node in nodes)
            {
                string anchor = EngineModel.AsString(node, "anchorId");
                if (anchor != null) anchoredMarkers.Add(anchor);
            }
            nodes.Sort(delegate(Dictionary<string, object> a, Dictionary<string, object> b) { return EngineModel.Num(a, "layer").CompareTo(EngineModel.Num(b, "layer")); });
            foreach (var node in nodes)
            {
                double wx = EngineModel.Num(node, "x"), wy = EngineModel.Num(node, "y");
                if (Equals(EngineModel.AsString(node, "id"), selectedId) && dragging)
                {
                    wx = dragNodeX; wy = dragNodeY;
                }
                DrawNode(g, scene, node, wx, wy);
            }
        }

        private void DrawNode(Graphics g, Dictionary<string, object> scene, Dictionary<string, object> node, double wx, double wy)
        {
            try
            {
                var p = EngineModel.Point(scene, node, null);
                double x = p["x"] + (wx - EngineModel.Num(node, "x"));
                double y = p["y"] + (wy - EngineModel.Num(node, "y"));
                string type = EngineModel.AsString(node, "type");
                bool active = EngineModel.Active(scene, node);
                int alpha = active ? 240 : 80;
                float w = (float)(EngineModel.Num(node, "width") * scale), h = (float)(EngineModel.Num(node, "height") * scale);
                PointF center = menuMode ? ToScreen(x + EngineModel.Num(node, "width") / 2, y + EngineModel.Num(node, "height") / 2) : ToScreen(x, y);
                bool selected = Equals(EngineModel.AsString(node, "id"), selectedId);
                string name = EngineModel.AsString(node, "name");
                var components = EngineModel.AsObject(node["components"]);

                if (type == "prop")
                {
                    var appearance = components == null ? null : EngineModel.AsObject(components.ContainsKey("Appearance") ? components["Appearance"] : null);
                    string kind = appearance == null ? "crate" : (EngineModel.AsString(appearance, "kind") ?? "crate");
                    Color color = PropColor(kind, appearance);
                    var rect = new RectangleF(center.X - w / 2, center.Y - h / 2, w, h);
                    float shadow = Math.Max(2f, h * 0.16f);
                    using (var brush = new SolidBrush(Color.FromArgb(alpha / 4, Color.Black)))
                        g.FillEllipse(brush, rect.Left + 1, rect.Bottom - shadow, rect.Width, shadow * 2);
                    var light = components == null ? null : EngineModel.AsObject(components.ContainsKey("PointLight") ? components["PointLight"] : null);
                    if (light != null && EngineModel.AsBool(light, "enabled"))
                    {
                        float glow = Math.Max(w, h) * 1.35f;
                        for (int i = 3; i >= 1; i--)
                            using (var brush = new SolidBrush(Color.FromArgb(14 * i / 3 + 8, Color.FromArgb(255, 214, 150))))
                                g.FillEllipse(brush, center.X - glow * i / 3, center.Y - glow * i / 3, glow * i * 2 / 3, glow * i * 2 / 3);
                    }
                    DrawProp(g, rect, kind, Color.FromArgb(alpha, color));
                }
                else if (type == "spawn")
                {
                    string kind = "slime";
                    var spawn = components == null ? null : EngineModel.AsObject(components.ContainsKey("Spawn") ? components["Spawn"] : null);
                    if (spawn != null && EngineModel.AsString(spawn, "kind") != null) kind = EngineModel.AsString(spawn, "kind");
                    DrawEnemy(g, center, kind, alpha);
                }
                else if (type == "marker")
                {
                    DrawDiamond(g, center, 8f, Color.FromArgb(alpha, Color.FromArgb(84, 198, 216)), Color.FromArgb(alpha, theme.Background));
                    var data = EngineModel.AsObject(node["data"]);
                    string key = data == null ? null : EngineModel.AsString(data, "key");
                    string markerId = EngineModel.AsString(node, "id");
                    bool anchored = anchoredMarkers.Contains(markerId);
                    if (key != null && (selected || (scale >= 0.8 && !anchored)))
                        DrawPill(g, key, new Point((int)center.X + 12, (int)center.Y - 9), theme.Foreground);
                }
                else if (type == "anchor")
                {
                    var data = EngineModel.AsObject(node["data"]);
                    string role = data == null ? "spawn" : (EngineModel.AsString(data, "role") ?? "spawn");
                    Color color = role == "spawn" ? Color.FromArgb(120, 206, 140) : role == "exit" ? Color.FromArgb(96, 190, 212) : Color.FromArgb(168, 142, 220);
                    using (var brush = new SolidBrush(Color.FromArgb(alpha, color))) g.FillEllipse(brush, center.X - 10, center.Y - 10, 20, 20);
                    using (var pen = new Pen(Color.FromArgb(alpha, theme.Background), 2f)) g.DrawEllipse(pen, center.X - 10, center.Y - 10, 20, 20);
                    string glyph = role == "spawn" ? "S" : role == "exit" ? "E" : "N";
                    using (var font = new Font("Consolas", 8f, FontStyle.Bold))
                        TextRenderer.DrawText(g, glyph, font, new Point((int)center.X - 4, (int)center.Y - 6), Color.FromArgb(alpha, Color.White));
                    if (selected || scale >= 0.8) DrawPill(g, name, new Point((int)center.X + 13, (int)center.Y - 9), color);
                }
                else if (type == "group")
                {
                    var rect = new RectangleF(center.X - 9, center.Y - 9, 18, 18);
                    using (var brush = new SolidBrush(Color.FromArgb(alpha / 3, theme.Surface))) g.FillRectangle(brush, rect);
                    using (var pen = new Pen(Color.FromArgb(alpha, theme.Muted), 1f) { DashStyle = DashStyle.Dot }) g.DrawRectangle(pen, rect.X, rect.Y, rect.Width, rect.Height);
                    using (var pen = new Pen(Color.FromArgb(alpha, theme.Muted), 1f))
                    {
                        g.DrawLine(pen, center.X - 4, center.Y - 9, center.X - 4, center.Y + 9);
                        g.DrawLine(pen, center.X + 4, center.Y - 9, center.X + 4, center.Y + 9);
                    }
                }
                else if (type == "ui")
                {
                    var rect = new RectangleF(center.X - w / 2, center.Y - h / 2, w, h);
                    var style = components == null ? null : EngineModel.AsObject(components.ContainsKey("UIStyle") ? components["UIStyle"] : null);
                    Color fill = style == null ? Color.FromArgb(80, 110, 160) : SafeColor(EngineModel.AsString(style, "background"), Color.FromArgb(80, 110, 160));
                    Color textColor = style == null ? Color.White : SafeColor(EngineModel.AsString(style, "color"), Color.White);
                    using (var brush = new SolidBrush(Color.FromArgb(alpha, fill))) g.FillRectangle(brush, rect);
                    using (var pen = new Pen(Color.FromArgb(alpha, Color.FromArgb(150, 190, 240)), 1f)) g.DrawRectangle(pen, rect.X, rect.Y, rect.Width, rect.Height);
                    var text = components == null ? null : EngineModel.AsObject(components.ContainsKey("Text") ? components["Text"] : null);
                    string label = text == null ? null : EngineModel.AsString(text, "text");
                    if (!string.IsNullOrEmpty(label) && rect.Width > 24 && rect.Height > 12)
                    {
                        using (var font = new Font("Microsoft YaHei UI", 8.5f))
                        {
                            var area = Rectangle.Round(rect);
                            TextRenderer.DrawText(g, label, font, area, Color.FromArgb(alpha, textColor),
                                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine);
                        }
                    }
                }

                if (!selected && scale >= 1.5 && type != "marker")
                    DrawPill(g, name, new Point((int)Math.Round(center.X - Math.Max(w / 2, 12)), (int)Math.Round(center.Y - Math.Max(h / 2, 10) - 18)), theme.Foreground);
            }
            catch (EngineValidationException) { }
        }

        private static Color PropColor(string kind, Dictionary<string, object> appearance)
        {
            if (kind == "chest")
            {
                switch (appearance == null ? "oak" : EngineModel.AsString(appearance, "chestStyle"))
                {
                    case "velvet": return Color.FromArgb(134, 60, 69);
                    case "verdigris": return Color.FromArgb(67, 127, 112);
                    case "moonstone": return Color.FromArgb(184, 188, 178);
                    case "cinder": return Color.FromArgb(70, 77, 80);
                    default: return Color.FromArgb(154, 112, 73);
                }
            }
            string raw = appearance == null ? null : EngineModel.AsString(appearance, "color");
            if (!string.IsNullOrEmpty(raw)) { try { return ColorTranslator.FromHtml(raw); } catch { } }
            switch (kind)
            {
                case "barrel": return Color.FromArgb(156, 112, 72);
                case "desk": return Color.FromArgb(126, 96, 66);
                case "shelf": return Color.FromArgb(112, 92, 70);
                case "lamp": return Color.FromArgb(206, 178, 118);
                case "pillar": return Color.FromArgb(150, 152, 158);
                case "rubble": return Color.FromArgb(112, 114, 120);
                case "blood": return Color.FromArgb(138, 44, 48);
                case "door": return Color.FromArgb(104, 78, 60);
                case "stele": return Color.FromArgb(132, 138, 144);
                case "altar": return Color.FromArgb(124, 104, 126);
                case "sigil": return Color.FromArgb(88, 164, 184);
                case "urn": return Color.FromArgb(151, 106, 77);
                case "planter": return Color.FromArgb(101, 139, 78);
                case "sack": return Color.FromArgb(151, 135, 98);
                case "books": return Color.FromArgb(117, 83, 66);
                case "rug": return Color.FromArgb(104, 65, 57);
                case "banner": return Color.FromArgb(117, 72, 62);
                case "house": return Color.FromArgb(105, 123, 111);
                case "tree": return Color.FromArgb(87, 112, 75);
                case "bush": return Color.FromArgb(79, 110, 68);
                case "well": return Color.FromArgb(143, 151, 133);
                case "bench": return Color.FromArgb(129, 105, 70);
                default: return Color.FromArgb(140, 114, 84);
            }
        }

        private void DrawProp(Graphics g, RectangleF rect, string kind, Color color)
        {
            if (rect.Width < 10 || rect.Height < 10)
            {
                using (var brush = new SolidBrush(color)) g.FillRectangle(brush, rect);
                using (var pen = new Pen(Color.FromArgb(140, theme.Background), 1f)) g.DrawRectangle(pen, rect.X, rect.Y, rect.Width, rect.Height);
                return;
            }
            Color light = ControlPaint.Light(color, 0.25f);
            Color dark = ControlPaint.Dark(color, 0.3f);
            switch (kind)
            {
                case "blood":
                    using (var brush = new SolidBrush(Color.FromArgb(color.A - 40, color)))
                        g.FillEllipse(brush, rect);
                    using (var brush = new SolidBrush(Color.FromArgb(color.A - 80, dark)))
                    {
                        g.FillEllipse(brush, rect.Left + rect.Width * 0.62f, rect.Top + rect.Height * 0.16f, rect.Width * 0.22f, rect.Height * 0.22f);
                        g.FillEllipse(brush, rect.Left + rect.Width * 0.16f, rect.Top + rect.Height * 0.58f, rect.Width * 0.18f, rect.Height * 0.18f);
                    }
                    return;
                case "sigil":
                    using (var pen = new Pen(color, 2f)) g.DrawEllipse(pen, rect);
                    using (var pen = new Pen(Color.FromArgb(color.A, light), 1.4f))
                    {
                        var star = new[] {
                            new PointF(rect.Left + rect.Width / 2, rect.Top + 3),
                            new PointF(rect.Right - 4, rect.Top + rect.Height * 0.62f),
                            new PointF(rect.Left + 4, rect.Top + rect.Height * 0.38f),
                            new PointF(rect.Right - 4, rect.Top + rect.Height * 0.38f),
                            new PointF(rect.Left + 4, rect.Top + rect.Height * 0.62f)
                        };
                        g.DrawPolygon(pen, star);
                    }
                    return;
            }

            using (var brush = new SolidBrush(color)) g.FillRectangle(brush, rect);
            Color outline = theme.Background.GetBrightness() < 0.5f ? ControlPaint.Light(color, 0.55f) : dark;
            using (var pen = new Pen(Color.FromArgb(Math.Min(230, (int)color.A), outline), 1.2f)) g.DrawRectangle(pen, rect.X, rect.Y, rect.Width, rect.Height);
            using (var pen = new Pen(Color.FromArgb(color.A, light), 1f))
            using (var brush = new SolidBrush(Color.FromArgb(color.A, light)))
            using (var darkBrush = new SolidBrush(Color.FromArgb(color.A, dark)))
            {
                float inset = Math.Max(2f, rect.Width * 0.16f);
                switch (kind)
                {
                    case "tree":
                    case "bush":
                        g.FillEllipse(darkBrush, rect.Left + rect.Width * .10f, rect.Top + rect.Height * .15f, rect.Width * .80f, rect.Height * .75f);
                        g.FillEllipse(brush, rect.Left + rect.Width * .25f, rect.Top + rect.Height * .10f, rect.Width * .50f, rect.Height * .55f);
                        g.DrawEllipse(pen, rect.Left + rect.Width * .40f, rect.Top + rect.Height * .43f, rect.Width * .20f, rect.Height * .20f);
                        break;
                    case "well":
                        g.FillEllipse(darkBrush, rect.Left + rect.Width * .17f, rect.Top + rect.Height * .17f, rect.Width * .66f, rect.Height * .66f);
                        g.DrawEllipse(pen, rect.Left + rect.Width * .10f, rect.Top + rect.Height * .10f, rect.Width * .80f, rect.Height * .80f);
                        break;
                    case "bench":
                        for (int plank = 1; plank <= 3; plank++)
                            g.DrawLine(pen, rect.Left + 3, rect.Top + rect.Height * plank * .23f, rect.Right - 3, rect.Top + rect.Height * plank * .23f);
                        break;
                    case "urn":
                    case "sack":
                        g.FillEllipse(darkBrush, rect.Left + rect.Width * .15f, rect.Top + rect.Height * .22f, rect.Width * .7f, rect.Height * .65f);
                        g.DrawEllipse(pen, rect.Left + rect.Width * .30f, rect.Top + rect.Height * .10f, rect.Width * .4f, rect.Height * .25f);
                        break;
                    case "planter":
                        g.FillEllipse(darkBrush, rect.Left + rect.Width * .28f, rect.Top + rect.Height * .50f, rect.Width * .44f, rect.Height * .42f);
                        for (int leaf = 0; leaf < 3; leaf++)
                            g.FillEllipse(brush, rect.Left + rect.Width * (.08f + leaf * .26f), rect.Top + rect.Height * .15f, rect.Width * .30f, rect.Height * .50f);
                        break;
                    case "books":
                        for (int book = 0; book < 3; book++)
                            g.DrawRectangle(pen, rect.Left + rect.Width * (.12f + book % 2 * .08f), rect.Top + rect.Height * (.15f + book * .22f), rect.Width * .68f, rect.Height * .18f);
                        break;
                    case "rug":
                    case "banner":
                        g.DrawRectangle(pen, rect.Left + rect.Width * .12f, rect.Top + rect.Height * .12f, rect.Width * .76f, rect.Height * .76f);
                        g.DrawLine(pen, rect.Left + rect.Width * .3f, rect.Top + rect.Height * .5f, rect.Left + rect.Width * .7f, rect.Top + rect.Height * .5f);
                        g.DrawLine(pen, rect.Left + rect.Width * .5f, rect.Top + rect.Height * .3f, rect.Left + rect.Width * .5f, rect.Top + rect.Height * .7f);
                        break;
                    case "chest":
                        g.DrawLine(pen, rect.Left + rect.Width * .25f, rect.Top + 2, rect.Left + rect.Width * .25f, rect.Bottom - 2);
                        g.DrawLine(pen, rect.Left + rect.Width * .75f, rect.Top + 2, rect.Left + rect.Width * .75f, rect.Bottom - 2);
                        g.DrawLine(pen, rect.Left + 2, rect.Top + rect.Height * .6f, rect.Right - 2, rect.Top + rect.Height * .6f);
                        g.FillRectangle(brush, rect.Left + rect.Width * .43f, rect.Top + rect.Height * .5f, rect.Width * .14f, rect.Height * .3f);
                        break;
                    case "crate":
                        g.DrawRectangle(pen, rect.X + inset, rect.Y + inset, rect.Width - inset * 2, rect.Height - inset * 2);
                        g.DrawLine(pen, rect.X + inset, rect.Y + inset, rect.Right - inset, rect.Bottom - inset);
                        g.DrawLine(pen, rect.Right - inset, rect.Y + inset, rect.X + inset, rect.Bottom - inset);
                        break;
                    case "barrel":
                        g.FillRectangle(darkBrush, rect.X, rect.Y + rect.Height * 0.28f, rect.Width, Math.Max(1.5f, rect.Height * 0.07f));
                        g.FillRectangle(darkBrush, rect.X, rect.Y + rect.Height * 0.66f, rect.Width, Math.Max(1.5f, rect.Height * 0.07f));
                        g.DrawEllipse(pen, rect.X + 1, rect.Y + 1, rect.Width - 2, rect.Height * 0.3f);
                        g.DrawEllipse(pen, rect.X + 1, rect.Bottom - rect.Height * 0.3f - 1, rect.Width - 2, rect.Height * 0.3f);
                        break;
                    case "desk":
                        g.FillRectangle(brush, rect.X, rect.Y, rect.Width, Math.Max(2f, rect.Height * 0.22f));
                        g.FillRectangle(darkBrush, rect.X + rect.Width * 0.12f, rect.Bottom - rect.Height * 0.24f, Math.Max(2f, rect.Width * 0.1f), rect.Height * 0.24f);
                        g.FillRectangle(darkBrush, rect.Right - rect.Width * 0.22f, rect.Bottom - rect.Height * 0.24f, Math.Max(2f, rect.Width * 0.1f), rect.Height * 0.24f);
                        break;
                    case "shelf":
                        for (int i = 1; i <= 3; i++) g.DrawLine(pen, rect.X + 1, rect.Y + rect.Height * i / 4f, rect.Right - 1, rect.Y + rect.Height * i / 4f);
                        g.DrawLine(pen, rect.Left + rect.Width * 0.5f, rect.Y + 1, rect.Left + rect.Width * 0.5f, rect.Bottom - 1);
                        break;
                    case "lamp":
                        g.DrawLine(pen, rect.Left + rect.Width / 2, rect.Top + rect.Height * 0.35f, rect.Left + rect.Width / 2, rect.Bottom - 2);
                        g.FillEllipse(brush, rect.Left + rect.Width * 0.22f, rect.Top + 2, rect.Width * 0.56f, rect.Height * 0.4f);
                        g.DrawEllipse(pen, rect.Left + rect.Width * 0.22f, rect.Top + 2, rect.Width * 0.56f, rect.Height * 0.4f);
                        break;
                    case "pillar":
                        g.DrawEllipse(pen, rect.X + 1, rect.Y + 1, rect.Width - 2, rect.Height - 2);
                        g.DrawEllipse(pen, rect.X + rect.Width * 0.26f, rect.Y + rect.Height * 0.22f, rect.Width * 0.48f, rect.Height * 0.48f);
                        break;
                    case "rubble":
                        g.FillPolygon(darkBrush, new[] {
                            new PointF(rect.Left + 2, rect.Bottom - 2),
                            new PointF(rect.Left + rect.Width * 0.3f, rect.Top + rect.Height * 0.4f),
                            new PointF(rect.Left + rect.Width * 0.55f, rect.Bottom - 2) });
                        g.FillPolygon(brush, new[] {
                            new PointF(rect.Left + rect.Width * 0.45f, rect.Bottom - 2),
                            new PointF(rect.Left + rect.Width * 0.7f, rect.Top + rect.Height * 0.3f),
                            new PointF(rect.Right - 2, rect.Bottom - 2) });
                        break;
                    case "door":
                        g.DrawRectangle(pen, rect.X + rect.Width * 0.14f, rect.Y + 2, rect.Width * 0.72f, rect.Height - 4);
                        g.FillEllipse(darkBrush, rect.Right - rect.Width * 0.3f, rect.Top + rect.Height * 0.48f, Math.Max(2f, rect.Width * 0.1f), Math.Max(2f, rect.Width * 0.1f));
                        break;
                    case "stele":
                        g.DrawRectangle(pen, rect.X + rect.Width * 0.24f, rect.Y + 2, rect.Width * 0.52f, rect.Height - 4);
                        for (int i = 0; i < 3; i++) g.DrawLine(pen, rect.X + rect.Width * 0.34f, rect.Y + rect.Height * (0.3f + i * 0.16f), rect.Right - rect.Width * 0.34f, rect.Y + rect.Height * (0.3f + i * 0.16f));
                        break;
                    case "altar":
                        g.FillRectangle(brush, rect.X + rect.Width * 0.18f, rect.Y + rect.Height * 0.2f, rect.Width * 0.64f, rect.Height * 0.6f);
                        g.DrawRectangle(pen, rect.X + rect.Width * 0.18f, rect.Y + rect.Height * 0.2f, rect.Width * 0.64f, rect.Height * 0.6f);
                        break;
                    default:
                        g.DrawRectangle(pen, rect.X + inset, rect.Y + inset, rect.Width - inset * 2, rect.Height - inset * 2);
                        break;
                }
            }
        }

        private void DrawEnemy(Graphics g, PointF center, string kind, int alpha)
        {
            Color color = kind == "crawler" ? Color.FromArgb(204, 128, 86) : kind == "shooter" ? Color.FromArgb(158, 126, 208) : Color.FromArgb(112, 176, 112);
            using (var shadow = new SolidBrush(Color.FromArgb(alpha / 4, Color.Black)))
                g.FillEllipse(shadow, center.X - 9, center.Y + 4, 18, 7);
            using (var brush = new SolidBrush(Color.FromArgb(alpha, color)))
            using (var pen = new Pen(Color.FromArgb(alpha, Color.FromArgb(24, 28, 34)), 1.4f))
            using (var white = new SolidBrush(Color.FromArgb(alpha, Color.White)))
            using (var pupil = new SolidBrush(Color.FromArgb(alpha, Color.FromArgb(28, 32, 40))))
            {
                if (kind == "crawler")
                {
                    var diamond = new[] {
                        new PointF(center.X, center.Y - 10), new PointF(center.X + 10, center.Y),
                        new PointF(center.X, center.Y + 10), new PointF(center.X - 10, center.Y) };
                    using (var leg = new Pen(Color.FromArgb(alpha, color), 1.6f))
                    {
                        for (int i = 0; i < 3; i++)
                        {
                            float y = center.Y - 5 + i * 5;
                            g.DrawLine(leg, center.X - 8, y, center.X - 14, y - 2);
                            g.DrawLine(leg, center.X + 8, y, center.X + 14, y - 2);
                        }
                    }
                    g.FillPolygon(brush, diamond);
                    g.DrawPolygon(pen, diamond);
                }
                else if (kind == "shooter")
                {
                    var tri = new[] { new PointF(center.X, center.Y - 11), new PointF(center.X + 11, center.Y + 9), new PointF(center.X - 11, center.Y + 9) };
                    g.FillPolygon(brush, tri);
                    g.DrawPolygon(pen, tri);
                }
                else
                {
                    g.FillEllipse(brush, center.X - 11, center.Y - 9, 22, 19);
                    g.DrawEllipse(pen, center.X - 11, center.Y - 9, 22, 19);
                    using (var shine = new SolidBrush(Color.FromArgb(alpha / 3, Color.White)))
                        g.FillEllipse(shine, center.X - 7, center.Y - 6, 8, 5);
                }
                g.FillEllipse(white, center.X - 6, center.Y - 3, 4, 4);
                g.FillEllipse(white, center.X + 2, center.Y - 3, 4, 4);
                g.FillEllipse(pupil, center.X - 5, center.Y - 2, 2, 2);
                g.FillEllipse(pupil, center.X + 3, center.Y - 2, 2, 2);
            }
        }

        private static void DrawDiamond(Graphics g, PointF center, float radius, Color fill, Color border)
        {
            var pts = new[] {
                new PointF(center.X, center.Y - radius), new PointF(center.X + radius, center.Y),
                new PointF(center.X, center.Y + radius), new PointF(center.X - radius, center.Y) };
            using (var brush = new SolidBrush(fill)) g.FillPolygon(brush, pts);
            using (var pen = new Pen(border, 1.4f)) g.DrawPolygon(pen, pts);
            using (var brush = new SolidBrush(Color.FromArgb(220, Color.White))) g.FillEllipse(brush, center.X - 2, center.Y - 2, 4, 4);
        }

        private void DrawPill(Graphics g, string text, Point location, Color color)
        {
            if (string.IsNullOrEmpty(text)) return;
            using (var font = new Font("Microsoft YaHei UI", 8f))
            {
                Size size = TextRenderer.MeasureText(text, font);
                var pill = new Rectangle(location.X - 3, location.Y - 1, size.Width + 8, size.Height + 2);
                using (var back = new SolidBrush(Color.FromArgb(185, theme.Surface))) g.FillRectangle(back, pill);
                using (var pen = new Pen(Color.FromArgb(70, theme.Border))) g.DrawRectangle(pen, pill);
                TextRenderer.DrawText(g, text, font, new Point(pill.Left + 4, pill.Top + 1), color);
            }
        }

        private static Color SafeColor(string value, Color fallback)
        {
            try { return string.IsNullOrEmpty(value) ? fallback : ColorTranslator.FromHtml(value); }
            catch { return fallback; }
        }

        private void DrawSelection(Graphics g)
        {
            var node = SelectedNode();
            if (node == null) return;
            var scene = Scene();
            var p = EngineModel.Point(scene, node, null);
            double x = p["x"], y = p["y"];
            if (dragging) { x = dragNodeX; y = dragNodeY; }
            string type = EngineModel.AsString(node, "type");
            float w = (float)(EngineModel.Num(node, "width") * scale), h = (float)(EngineModel.Num(node, "height") * scale);
            if (type == "marker" || type == "anchor" || type == "spawn") { w = 22; h = 22; }
            if (type == "group") { w = 20; h = 20; }
            PointF center = menuMode ? ToScreen(x + EngineModel.Num(node, "width") / 2, y + EngineModel.Num(node, "height") / 2) : ToScreen(x, y);
            var rect = Rectangle.FromLTRB(Round(center.X - w / 2), Round(center.Y - h / 2), Round(center.X + w / 2), Round(center.Y + h / 2));

            string anchorId = EngineModel.AsString(node, "anchorId");
            if (anchorId != null && scene != null)
            {
                var marker = EngineModel.ById(scene, anchorId);
                if (marker != null)
                {
                    var mp = EngineModel.Point(scene, marker, null);
                    PointF target = ToScreen(mp["x"], mp["y"]);
                    using (var pen = new Pen(Color.FromArgb(150, theme.Accent)) { DashStyle = DashStyle.Dot })
                        g.DrawLine(pen, center.X, center.Y, target.X, target.Y);
                    using (var pen = new Pen(Color.FromArgb(190, theme.Accent)))
                        g.DrawEllipse(pen, target.X - 5, target.Y - 5, 10, 10);
                }
            }

            using (var pen = new Pen(theme.Accent, 2f)) g.DrawRectangle(pen, rect);
            if (type == "prop" || type == "ui")
            {
                int size = 6;
                using (var fill = new SolidBrush(theme.Background))
                using (var border = new Pen(theme.Accent, 1.5f))
                {
                    int cx = rect.Left, cy = rect.Top, mx = rect.Left + rect.Width / 2, my = rect.Top + rect.Height / 2;
                    int rx = rect.Right, by = rect.Bottom;
                    Point[] handles = {
                        new Point(cx, cy), new Point(mx, cy), new Point(rx, cy),
                        new Point(rx, my), new Point(rx, by), new Point(mx, by),
                        new Point(cx, by), new Point(cx, my)
                    };
                    foreach (Point handle in handles)
                    {
                        var box = new Rectangle(handle.X - size / 2, handle.Y - size / 2, size, size);
                        g.FillRectangle(fill, box);
                        g.DrawRectangle(border, box);
                    }
                }
                string sizeText = Math.Round(EngineModel.Num(node, "width")) + " × " + Math.Round(EngineModel.Num(node, "height"));
                using (var font = new Font("Consolas", 8f))
                {
                    Size measured = TextRenderer.MeasureText(sizeText, font);
                    var badge = new Rectangle(rect.Left, rect.Bottom + 4, measured.Width + 8, measured.Height + 2);
                    using (var back = new SolidBrush(Color.FromArgb(190, theme.Surface))) g.FillRectangle(back, badge);
                    using (var pen = new Pen(Color.FromArgb(90, theme.Accent))) g.DrawRectangle(pen, badge);
                    TextRenderer.DrawText(g, sizeText, font, new Point(badge.Left + 4, badge.Top + 1), theme.Accent);
                }
            }
        }

        #region Input
        private bool IsPanGesture(MouseEventArgs e) { return e.Button == MouseButtons.Middle || (e.Button == MouseButtons.Left && tool == EditorTool.Pan); }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            Focus();
            if (IsPanGesture(e))
            {
                panning = true;
                panStart = e.Location;
                panOriginX = cameraX;
                panOriginY = cameraY;
                Cursor = Cursors.SizeAll;
                return;
            }
            if (e.Button != MouseButtons.Left) return;
            if (tool == EditorTool.Brush || tool == EditorTool.Erase || tool == EditorTool.Rect || tool == EditorTool.Fill || tool == EditorTool.Picker)
            {
                BeginTileStroke(e);
                return;
            }
            var node = HitTest(e.Location);
            if (node != null)
            {
                Select(EngineModel.AsString(node, "id"));
                BeginNodeDrag(node, e.Location);
            }
            else Select(null);
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            hoverCell = CellAt(e.Location);
            StatusChanged(this, EventArgs.Empty);
            if (panning)
            {
                cameraX = panOriginX + (e.X - panStart.X);
                cameraY = panOriginY + (e.Y - panStart.Y);
                Invalidate();
                return;
            }
            if (strokeActive) { ContinueTileStroke(e); return; }
            if (dragging)
            {
                var world = ToWorld(e.Location);
                if (resizing)
                {
                    dragNodeW = Math.Max(8, SnapValue(world.X - dragOffsetX));
                    dragNodeH = Math.Max(8, SnapValue(world.Y - dragOffsetY));
                }
                else
                {
                    dragNodeX = SnapValue(dragNodeX + (world.X - ToWorld(dragStart).X));
                    dragNodeY = SnapValue(dragNodeY + (world.Y - ToWorld(dragStart).Y));
                    dragStart = e.Location;
                }
                Invalidate();
            }
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (panning) { panning = false; Cursor = tool == EditorTool.Pan ? Cursors.Hand : Cursors.Default; return; }
            if (strokeActive) { EndTileStroke(); return; }
            if (!dragging) return;
            dragging = false;
            var node = SelectedNode();
            if (node == null) return;
            bool wasResizing = resizing;
            resizing = false;
            Mutate(delegate(Dictionary<string, object> scene)
            {
                var target = EngineModel.ById(scene, selectedId);
                if (target == null) return;
                target["x"] = dragNodeX;
                target["y"] = dragNodeY;
                if (wasResizing) { target["width"] = dragNodeW; target["height"] = dragNodeH; }
            });
        }

        protected override void OnMouseWheel(MouseEventArgs e)
        {
            base.OnMouseWheel(e);
            ZoomBy(Math.Exp(-e.Delta * 0.0015), e.Location);
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            hoverCell = new Point(-1, -1);
            StatusChanged(this, EventArgs.Empty);
        }

        private void BeginNodeDrag(Dictionary<string, object> node, Point location)
        {
            string type = EngineModel.AsString(node, "type");
            dragging = true;
            resizing = false;
            dragStart = location;
            dragNodeX = EngineModel.Num(node, "x");
            dragNodeY = EngineModel.Num(node, "y");
            dragNodeW = EngineModel.Num(node, "width");
            dragNodeH = EngineModel.Num(node, "height");
            if (type == "prop" || type == "ui")
            {
                var scene = Scene();
                var p = EngineModel.Point(scene, node, null);
                PointF corner = menuMode ? ToScreen(p["x"] + dragNodeW, p["y"] + dragNodeH) : ToScreen(p["x"] + dragNodeW / 2, p["y"] + dragNodeH / 2);
                if (Math.Abs(location.X - corner.X) < 9 && Math.Abs(location.Y - corner.Y) < 9)
                {
                    resizing = true;
                    var world = ToWorld(location);
                    dragOffsetX = world.X - (p["x"] + (menuMode ? dragNodeW : dragNodeW / 2));
                    dragOffsetY = world.Y - (p["y"] + (menuMode ? dragNodeH : dragNodeH / 2));
                }
            }
        }

        private double SnapValue(double value) { return snap ? Math.Round(value / snapSize) * snapSize : Math.Round(value); }

        private Dictionary<string, object> HitTest(Point location)
        {
            var scene = Scene();
            if (scene == null) return null;
            var nodes = new List<Dictionary<string, object>>(EngineModel.Nodes(scene));
            nodes.Sort(delegate(Dictionary<string, object> a, Dictionary<string, object> b) { return EngineModel.Num(b, "layer").CompareTo(EngineModel.Num(a, "layer")); });
            foreach (var node in nodes)
            {
                try
                {
                    var p = EngineModel.Point(scene, node, null);
                    PointF center = menuMode ? ToScreen(p["x"] + EngineModel.Num(node, "width") / 2, p["y"] + EngineModel.Num(node, "height") / 2) : ToScreen(p["x"], p["y"]);
                    double halfW = Math.Max(10, EngineModel.Num(node, "width") * scale / 2);
                    double halfH = Math.Max(10, EngineModel.Num(node, "height") * scale / 2);
                    if (Math.Abs(location.X - center.X) <= halfW && Math.Abs(location.Y - center.Y) <= halfH) return node;
                }
                catch (EngineValidationException) { }
            }
            return null;
        }

        private void BeginTileStroke(MouseEventArgs e)
        {
            var cell = CellAt(e.Location);
            var grid = Grid();
            if (!grid.InBounds(cell.X, cell.Y)) return;
            if (tool == EditorTool.Picker)
            {
                paintChar = grid.At(cell.X, cell.Y);
                Tool = EditorTool.Brush;
                return;
            }
            strokeActive = true;
            strokeStart = cell;
            strokeChar = tool == EditorTool.Erase ? '.' : paintChar;
            strokeRows = new List<string>(grid.Rows);
            if (tool == EditorTool.Rect || tool == EditorTool.Fill)
                strokeRows = tool == EditorTool.Fill ? grid.Fill(cell.X, cell.Y, strokeChar) : grid.PaintRect(cell.X, cell.Y, cell.X, cell.Y, strokeChar);
            else strokeRows = grid.Set(cell.X, cell.Y, strokeChar);
            Invalidate();
        }

        private void ContinueTileStroke(MouseEventArgs e)
        {
            var cell = CellAt(e.Location);
            var grid = Grid();
            if (!grid.InBounds(cell.X, cell.Y)) return;
            if (tool == EditorTool.Rect) strokeRows = grid.PaintRect(strokeStart.X, strokeStart.Y, cell.X, cell.Y, strokeChar);
            else if (tool == EditorTool.Brush || tool == EditorTool.Erase)
            {
                var current = new TileGrid(null);
                current.Rows.AddRange(strokeRows);
                if (current.InBounds(cell.X, cell.Y) && current.At(cell.X, cell.Y) != strokeChar)
                    strokeRows = current.Set(cell.X, cell.Y, strokeChar);
            }
            Invalidate();
        }

        private void EndTileStroke()
        {
            strokeActive = false;
            var rows = strokeRows;
            strokeRows = null;
            if (rows == null) return;
            SetTiles(rows);
        }

        protected override void OnDragEnter(DragEventArgs e)
        {
            base.OnDragEnter(e);
            e.Effect = e.Data.GetDataPresent("AbyssAsset") ? DragDropEffects.Copy : DragDropEffects.None;
        }

        protected override void OnDragDrop(DragEventArgs e)
        {
            base.OnDragDrop(e);
            var spec = e.Data.GetData("AbyssAsset") as string;
            if (spec == null) return;
            var parts = spec.Split('|');
            var world = ToWorld(PointToClient(new Point(e.X, e.Y)));
            double x = SnapValue(world.X), y = SnapValue(world.Y);
            AddNode(parts[0], parts.Length > 1 ? parts[1] : null, x, y);
        }
        #endregion
    }
}
