using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Windows.Forms;

namespace AbyssCode
{
    public sealed class EngineForm : Form
    {
        private readonly EditorSettings settings;
        private readonly string settingsDirectory;
        private readonly string frontendDirectory;
        private EngineStore store;
        private string sceneId;
        private bool menuMode;
        private string projectPath;
        private PlayServer playServer;

        private readonly MenuStrip menu = new MenuStrip();
        private readonly ToolStrip toolbar = new ToolStrip { GripStyle = ToolStripGripStyle.Hidden, Padding = new Padding(6, 4, 6, 4) };
        private readonly StatusStrip status = new StatusStrip();
        private readonly ToolStripStatusLabel sceneStatus = new ToolStripStatusLabel { Spring = true, TextAlign = ContentAlignment.MiddleLeft };
        private readonly ToolStripStatusLabel cellStatus = new ToolStripStatusLabel();
        private readonly ToolStripStatusLabel zoomStatus = new ToolStripStatusLabel();
        private readonly ToolStripStatusLabel revisionStatus = new ToolStripStatusLabel();
        private readonly ComboBox sceneBox = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 190 };
        private readonly EngineHierarchy hierarchy = new EngineHierarchy { Dock = DockStyle.Fill };
        private readonly EngineInspector inspector = new EngineInspector { Dock = DockStyle.Fill };
        private readonly EngineAssets assets = new EngineAssets { Dock = DockStyle.Fill };
        private readonly EngineViewport viewport = new EngineViewport { Dock = DockStyle.Fill };
        private readonly Label viewportCaption = new Label { Dock = DockStyle.Top, Height = 26, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(8, 0, 0, 0) };

        private ToolStripButton undoButton, redoButton, playButton, stopButton;
        private ToolStripMenuItem undoItem, redoItem, playItem, stopItem, saveItem, saveAsItem, gridItem, snapItem, darkItem, lightItem;
        private ToolStripButton selectButton, panButton, brushButton, rectButton, fillButton, pickerButton, eraseButton;
        private EditorTheme theme;

        internal EngineStore Store { get { return store; } }
        internal EngineViewport Viewport { get { return viewport; } }
        internal EngineHierarchy Hierarchy { get { return hierarchy; } }
        internal EngineInspector Inspector { get { return inspector; } }
        internal EngineAssets Assets { get { return assets; } }
        internal string SceneId { get { return sceneId; } }
        internal string ProjectPath { get { return projectPath; } }
        internal void SelectSceneForTest(string id) { SetScene(id); }
        internal void SelectMenuForTest() { SetMenu(); }
        internal void ApplyThemeForTest() { ApplyTheme(); }

        public EngineForm(EditorSettings settings, string settingsDirectory, string frontend, Dictionary<string, object> project, string path)
        {
            this.settings = settings;
            this.settingsDirectory = settingsDirectory;
            frontendDirectory = frontend;
            projectPath = path;
            theme = EditorTheme.For(settings.Theme);

            Text = "Abyss Engine — 深渊回响场景编辑器";
            AutoScaleMode = AutoScaleMode.Dpi;
            StartPosition = FormStartPosition.CenterScreen;
            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            int minWidth = Math.Min(1100, Math.Max(900, area.Width - 20));
            int minHeight = Math.Min(700, Math.Max(600, area.Height - 20));
            MinimumSize = new Size(minWidth, minHeight);
            Size = new Size(
                Math.Max(minWidth, Math.Min(settings.WindowWidth, area.Width)),
                Math.Max(minHeight, Math.Min(settings.WindowHeight, area.Height)));
            Font = new Font("Microsoft YaHei UI", 9f);

            BuildLayout();
            BuildMenu();
            BuildToolbar();
            BuildStatus();

            hierarchy.AddRequestedEvent += delegate(string type, string kind) { AddAtCenter(type, kind); };
            hierarchy.SelectionChanged += delegate
            {
                if (hierarchy.SelectedId != viewport.SelectedId) viewport.Select(hierarchy.SelectedId);
                inspector.Select(hierarchy.SelectedId);
                UpdateStatus();
            };
            viewport.SelectionChanged += delegate
            {
                hierarchy.Select(viewport.SelectedId);
                inspector.Select(viewport.SelectedId);
                UpdateStatus();
            };
            viewport.DocumentChanged += delegate { hierarchy.Rebuild(); assets.LoadProject(store, sceneId); UpdateStatus(); };
            viewport.StatusChanged += delegate { UpdateStatus(); };
            inspector.Changed += delegate { viewport.Invalidate(); hierarchy.Rebuild(); assets.LoadProject(store, sceneId); UpdateStatus(); };
            assets.SceneSelected += SetScene;
            assets.AssetRequested += HandleAssetRequest;
            assets.TileSelected += delegate(string kind, char tile) { viewport.PaintChar = tile; SetTool(EditorTool.Brush); };
            sceneBox.SelectedIndexChanged += delegate
            {
                var item = sceneBox.SelectedItem as SceneOption;
                if (item == null) return;
                if (item.IsMenu) { if (!menuMode) SetMenu(); }
                else if (item.Id != sceneId || menuMode) SetScene(item.Id);
            };

            LoadStore(project, path);
            ApplyTheme();
            if (settings.Maximized) WindowState = FormWindowState.Maximized;
            Shown += delegate
            {
                viewport.Fit();
                UpdateStatus();
                viewport.Focus();
            };
        }

        private sealed class SceneOption
        {
            public string Id;
            public string Name;
            public bool IsMenu;
            public override string ToString() { return Name; }
        }

        private void BuildLayout()
        {
            var leftSplit = new SplitContainer { Dock = DockStyle.Fill, Orientation = Orientation.Horizontal, SplitterWidth = 2, FixedPanel = FixedPanel.Panel2 };
            leftSplit.Panel1.Controls.Add(hierarchy);
            leftSplit.Panel2.Controls.Add(assets);
            leftSplit.Panel2.Controls.Add(new Label { Text = "资源 / 调色板", Dock = DockStyle.Top, Height = 24, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(6, 0, 0, 0) });

            var left = new Panel { Dock = DockStyle.Fill };
            left.Controls.Add(leftSplit);
            left.Controls.Add(new Label { Text = "场景层级", Dock = DockStyle.Top, Height = 24, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(6, 0, 0, 0) });

            var center = new Panel { Dock = DockStyle.Fill };
            center.Controls.Add(viewport);
            center.Controls.Add(viewportCaption);

            var right = new Panel { Dock = DockStyle.Fill };
            right.Controls.Add(inspector);
            right.Controls.Add(new Label { Text = "检视器", Dock = DockStyle.Top, Height = 24, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(6, 0, 0, 0) });

            var main = new SplitContainer { Dock = DockStyle.Fill, SplitterWidth = 3 };
            main.Panel1.Controls.Add(left);
            main.Panel2.Controls.Add(center);

            var root = new SplitContainer { Dock = DockStyle.Fill, SplitterWidth = 3 };
            root.Panel1.Controls.Add(main);
            root.Panel2.Controls.Add(right);

            Controls.Add(root);
            Controls.Add(status);
            Controls.Add(toolbar);
            Controls.Add(menu);
            MainMenuStrip = menu;
            PerformLayout();
            SizeChanged += delegate { SafeLayoutSplitters(root, main, leftSplit); };
            Shown += delegate { SafeLayoutSplitters(root, main, leftSplit); };
        }

        private bool layoutDone;

        private void SafeLayoutSplitters(SplitContainer root, SplitContainer main, SplitContainer left)
        {
            if (layoutDone || root.Width < 400) return;
            try
            {
                root.Panel2MinSize = 250;
                root.Panel1MinSize = 600;
                root.SplitterDistance = Math.Max(root.Panel1MinSize, root.Width - 292);

                main.Panel1MinSize = 200;
                main.Panel2MinSize = 360;
                main.SplitterDistance = 250;

                left.Panel1MinSize = 220;
                left.Panel2MinSize = 230;
                left.SplitterDistance = Math.Max(left.Panel1MinSize, left.Height - 300);
                layoutDone = true;
            }
            catch (InvalidOperationException) { }
            catch (ArgumentException) { }
        }

        private static ToolStripMenuItem Item(string text, Keys keys, Action action)
        {
            var item = new ToolStripMenuItem(text);
            if ((keys & Keys.Modifiers) == Keys.None && keys >= Keys.A && keys <= Keys.Z)
                item.ShortcutKeyDisplayString = keys.ToString();
            else
                item.ShortcutKeys = keys;
            item.Click += delegate { action(); };
            return item;
        }

        private void BuildMenu()
        {
            var file = new ToolStripMenuItem("文件(&F)");
            file.DropDownItems.Add(Item("新建工程", Keys.Control | Keys.N, NewProject));
            file.DropDownItems.Add(Item("从游戏地图导入…", Keys.Control | Keys.I, ImportGameMaps));
            file.DropDownItems.Add(Item("打开工程…", Keys.Control | Keys.O, OpenProject));
            file.DropDownItems.Add(new ToolStripSeparator());
            saveItem = Item("保存工程", Keys.Control | Keys.S, delegate { SaveProject(false); });
            saveAsItem = Item("另存为…", Keys.Control | Keys.Shift | Keys.S, delegate { SaveProject(true); });
            file.DropDownItems.AddRange(new ToolStripItem[] { saveItem, saveAsItem });
            file.DropDownItems.Add(new ToolStripSeparator());
            file.DropDownItems.Add(Item("退出", Keys.Alt | Keys.F4, Close));

            var edit = new ToolStripMenuItem("编辑(&E)");
            undoItem = Item("撤销", Keys.Control | Keys.Z, Undo);
            redoItem = Item("重做", Keys.Control | Keys.Y, Redo);
            edit.DropDownItems.AddRange(new ToolStripItem[] { undoItem, redoItem, new ToolStripSeparator() });
            edit.DropDownItems.Add(Item("复制对象", Keys.Control | Keys.D, delegate { viewport.DuplicateSelection(); }));
            edit.DropDownItems.Add(Item("删除对象", Keys.Delete, delegate { viewport.DeleteSelection(); }));
            edit.DropDownItems.Add(new ToolStripSeparator());
            edit.DropDownItems.Add(Item("新建分组", Keys.Control | Keys.G, delegate { AddAtCenter("group", null); }));

            var scene = new ToolStripMenuItem("场景(&C)");
            scene.DropDownItems.Add(Item("新建场景", Keys.None, NewScene));
            scene.DropDownItems.Add(Item("复制当前场景", Keys.None, DuplicateScene));
            scene.DropDownItems.Add(Item("删除当前场景", Keys.None, DeleteScene));
            scene.DropDownItems.Add(new ToolStripSeparator());
            scene.DropDownItems.Add(Item("设为工程入口", Keys.None, SetEntryScene));
            scene.DropDownItems.Add(Item("主菜单画布", Keys.None, SetMenu));
            scene.DropDownItems.Add(Item("切换到下一场景", Keys.None, delegate
            {
                var next = EngineModel.AsString(EngineModel.AsObject(CurrentScene()["base"]), "next");
                if (!string.IsNullOrEmpty(next)) SetScene(next);
            }));

            var tools = new ToolStripMenuItem("工具(&T)");
            tools.DropDownItems.Add(Item("选择", Keys.V, delegate { SetTool(EditorTool.Select); }));
            tools.DropDownItems.Add(Item("平移", Keys.H, delegate { SetTool(EditorTool.Pan); }));
            tools.DropDownItems.Add(Item("瓦片画笔", Keys.B, delegate { SetTool(EditorTool.Brush); }));
            tools.DropDownItems.Add(Item("矩形瓦片", Keys.R, delegate { SetTool(EditorTool.Rect); }));
            tools.DropDownItems.Add(Item("区域填充", Keys.G, delegate { SetTool(EditorTool.Fill); }));
            tools.DropDownItems.Add(Item("吸管", Keys.I, delegate { SetTool(EditorTool.Picker); }));
            tools.DropDownItems.Add(Item("橡皮", Keys.E, delegate { SetTool(EditorTool.Erase); }));
            tools.DropDownItems.Add(new ToolStripSeparator());
            tools.DropDownItems.Add(Item("插入行", Keys.None, delegate { EditTiles(delegate(TileGrid g) { return g.InsertRow(g.Height); }); }));
            tools.DropDownItems.Add(Item("插入列", Keys.None, delegate { EditTiles(delegate(TileGrid g) { return g.InsertColumn(g.Width); }); }));

            var play = new ToolStripMenuItem("运行(&R)");
            playItem = Item("在游戏中试玩", Keys.F5, Play);
            stopItem = Item("停止试玩", Keys.Shift | Keys.F5, StopPlay);
            play.DropDownItems.AddRange(new ToolStripItem[] { playItem, stopItem });
            play.DropDownItems.Add(new ToolStripSeparator());
            play.DropDownItems.Add(Item("在浏览器打开原版编辑器", Keys.None, OpenWebEditor));

            var view = new ToolStripMenuItem("视图(&V)");
            gridItem = Item("显示网格", Keys.None, delegate { viewport.ShowGrid = !viewport.ShowGrid; UpdateChecks(); });
            snapItem = Item("吸附到网格", Keys.None, delegate { viewport.Snap = !viewport.Snap; UpdateChecks(); });
            view.DropDownItems.AddRange(new ToolStripItem[] { gridItem, snapItem });
            view.DropDownItems.Add(Item("适合窗口", Keys.F, delegate { viewport.Fit(); UpdateStatus(); }));
            view.DropDownItems.Add(Item("放大", Keys.Control | Keys.Oemplus, delegate { viewport.ZoomBy(1.2, new Point(viewport.Width / 2, viewport.Height / 2)); }));
            view.DropDownItems.Add(Item("缩小", Keys.Control | Keys.OemMinus, delegate { viewport.ZoomBy(1 / 1.2, new Point(viewport.Width / 2, viewport.Height / 2)); }));
            view.DropDownItems.Add(Item("实际大小 100%", Keys.Control | Keys.D0, delegate { viewport.ZoomTo(1.0); UpdateStatus(); }));
            view.DropDownItems.Add(new ToolStripSeparator());
            darkItem = Item("深色主题", Keys.None, delegate { settings.Theme = "Dark"; ApplyTheme(); });
            lightItem = Item("浅色主题", Keys.None, delegate { settings.Theme = "Light"; ApplyTheme(); });
            view.DropDownItems.AddRange(new ToolStripItem[] { darkItem, lightItem });

            var help = new ToolStripMenuItem("帮助(&H)");
            help.DropDownItems.Add(Item("关于", Keys.None, ShowAbout));
            menu.Items.AddRange(new ToolStripItem[] { file, edit, scene, tools, play, view, help });
        }

        private void BuildToolbar()
        {
            toolbar.Items.Add(ToolButton("新建", delegate { NewProject(); }));
            toolbar.Items.Add(ToolButton("导入地图", delegate { ImportGameMaps(); }));
            toolbar.Items.Add(ToolButton("打开", delegate { OpenProject(); }));
            toolbar.Items.Add(ToolButton("保存", delegate { SaveProject(false); }));
            toolbar.Items.Add(new ToolStripSeparator());
            undoButton = ToolButton("撤销", Undo);
            redoButton = ToolButton("重做", Redo);
            toolbar.Items.Add(undoButton);
            toolbar.Items.Add(redoButton);
            toolbar.Items.Add(new ToolStripSeparator());
            selectButton = ToolButton("选择", delegate { SetTool(EditorTool.Select); });
            panButton = ToolButton("平移", delegate { SetTool(EditorTool.Pan); });
            brushButton = ToolButton("画笔", delegate { SetTool(EditorTool.Brush); });
            rectButton = ToolButton("矩形", delegate { SetTool(EditorTool.Rect); });
            fillButton = ToolButton("填充", delegate { SetTool(EditorTool.Fill); });
            pickerButton = ToolButton("吸管", delegate { SetTool(EditorTool.Picker); });
            eraseButton = ToolButton("橡皮", delegate { SetTool(EditorTool.Erase); });
            toolbar.Items.AddRange(new ToolStripItem[] { selectButton, panButton, brushButton, rectButton, fillButton, pickerButton, eraseButton });
            toolbar.Items.Add(new ToolStripSeparator());
            toolbar.Items.Add(new ToolStripLabel("场景"));
            toolbar.Items.Add(new ToolStripControlHost(sceneBox) { Margin = new Padding(2, 2, 6, 2) });
            toolbar.Items.Add(new ToolStripSeparator());
            toolbar.Items.Add(ToolButton("适合", delegate { viewport.Fit(); UpdateStatus(); }));
            toolbar.Items.Add(ToolButton("−", delegate { viewport.ZoomBy(1 / 1.25, new Point(viewport.Width / 2, viewport.Height / 2)); UpdateStatus(); }));
            toolbar.Items.Add(ToolButton("1:1", delegate { viewport.ZoomTo(1.0); UpdateStatus(); }));
            toolbar.Items.Add(ToolButton("＋", delegate { viewport.ZoomBy(1.25, new Point(viewport.Width / 2, viewport.Height / 2)); UpdateStatus(); }));
            playButton = ToolButton("▶ 试玩", Play);
            stopButton = ToolButton("■ 停止", StopPlay);
            toolbar.Items.Add(playButton);
            toolbar.Items.Add(stopButton);
        }

        private static ToolStripButton ToolButton(string text, Action action)
        {
            var button = new ToolStripButton(text) { DisplayStyle = ToolStripItemDisplayStyle.Text, Padding = new Padding(4, 0, 4, 0) };
            button.Click += delegate { action(); };
            return button;
        }

        private void BuildStatus()
        {
            status.Items.Add(sceneStatus);
            status.Items.Add(cellStatus);
            status.Items.Add(zoomStatus);
            status.Items.Add(revisionStatus);
        }

        private Dictionary<string, object> CurrentScene()
        {
            foreach (var item in EngineModel.AsArray(store.Project["scenes"]))
            {
                var scene = item as Dictionary<string, object>;
                if (scene != null && Object.Equals(EngineModel.AsString(scene, "id"), sceneId)) return scene;
            }
            return null;
        }

        private void LoadStore(Dictionary<string, object> project, string path)
        {
            menuMode = false;
            store = new EngineStore(project);
            projectPath = path;
            sceneId = EngineModel.AsString(store.Project, "entry");
            if (string.IsNullOrEmpty(sceneId)) sceneId = EngineModel.AsString(EngineModel.AsObject(EngineModel.AsArray(store.Project["scenes"])[0]), "id");
            RebindAll();
            viewport.Fit();
        }

        private void RebindAll()
        {
            if (menuMode)
            {
                viewport.AttachMenu(store);
                hierarchy.AttachMenu(store);
                inspector.AttachMenu(store);
            }
            else
            {
                viewport.Attach(store, sceneId);
                hierarchy.Attach(store, sceneId);
                inspector.Attach(store, sceneId);
            }
            assets.LoadProject(store, sceneId);
            RefreshSceneBox();
            UpdateStatus();
            UpdateChecks();
        }

        private void RefreshSceneBox()
        {
            sceneBox.Items.Clear();
            sceneBox.Items.Add(new SceneOption { IsMenu = true, Name = "主菜单" });
            foreach (var item in EngineModel.AsArray(store.Project["scenes"]))
            {
                var scene = item as Dictionary<string, object>;
                if (scene == null) continue;
                string id = EngineModel.AsString(scene, "id");
                sceneBox.Items.Add(new SceneOption { Id = id, Name = EngineModel.AsString(scene, "name") + (id == EngineModel.AsString(store.Project, "entry") ? "  ★" : "") });
            }
            for (int i = 0; i < sceneBox.Items.Count; i++)
            {
                var option = sceneBox.Items[i] as SceneOption;
                if (option != null && (menuMode ? option.IsMenu : (!option.IsMenu && option.Id == sceneId))) { sceneBox.SelectedIndex = i; break; }
            }
        }

        private void SetScene(string id)
        {
            sceneId = id;
            menuMode = false;
            viewport.Attach(store, id);
            hierarchy.Attach(store, id);
            inspector.Attach(store, id);
            assets.SelectScene(id);
            RefreshSceneBox();
            viewport.Fit();
            UpdateStatus();
        }

        private void SetMenu()
        {
            if (!EnsureMenu()) return;
            menuMode = true;
            viewport.AttachMenu(store);
            hierarchy.AttachMenu(store);
            inspector.AttachMenu(store);
            RefreshSceneBox();
            viewport.Fit();
            UpdateStatus();
        }

        private bool EnsureMenu()
        {
            try
            {
                store.Commit(delegate(Dictionary<string, object> project)
                {
                    var menu = EngineModel.AsObject(project.ContainsKey("menu") ? project["menu"] : null);
                    if (menu == null) { menu = EngineModel.Obj(); menu["nodes"] = EngineModel.Arr(); project["menu"] = menu; }
                    var nodes = EngineModel.AsArray(menu["nodes"]);
                    var known = new HashSet<string>(StringComparer.Ordinal);
                    foreach (var item in nodes)
                    {
                        var n = item as Dictionary<string, object>;
                        var data = n == null ? null : EngineModel.AsObject(n["data"]);
                        string target = EngineModel.AsString(data, "target");
                        if (target != null) known.Add(target);
                        var components = n == null ? null : EngineModel.AsObject(n["components"]);
                        if (components != null && !components.ContainsKey("UIStyle")) components["UIStyle"] = MenuStyle(target);
                    }
                    string[] targets = { "btn-story", "btn-start", "btn-settings" };
                    string[] labels = { "进入第一章", "无尽回廊", "设置" };
                    double[] xs = { 330, 280, 490 }, ys = { 330, 390, 390 }, widths = { 300, 190, 190 };
                    for (int i = 0; i < targets.Length; i++) if (!known.Contains(targets[i]))
                        nodes.Add(CreateMenuNode(targets[i], labels[i], xs[i], ys[i], widths[i]));
                });
                return true;
            }
            catch (EngineValidationException error)
            {
                MessageBox.Show(this, error.Message, "主菜单数据无效", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return false;
            }
        }

        private static Dictionary<string, object> CreateMenuNode(string target, string text, double x, double y, double width)
        {
            var node = EngineModel.Node("ui", text, x, y);
            node["width"] = width; node["height"] = 46.0;
            var data = EngineModel.AsObject(node["data"]); data["kind"] = "builtin"; data["target"] = target;
            var components = EngineModel.AsObject(node["components"]);
            components["Text"] = new Dictionary<string, object> { { "text", text } };
            components["UIStyle"] = MenuStyle(target);
            return node;
        }

        private static Dictionary<string, object> MenuStyle(string target)
        {
            bool primary = target == "btn-story";
            return new Dictionary<string, object>
            {
                { "background", primary ? "#d8a860" : "#202a39" }, { "color", primary ? "#241a0c" : "#e2e8f0" },
                { "fontSize", 14.0 }, { "opacity", 1.0 }, { "borderRadius", 12.0 }
            };
        }

        private void UpdateStatus()
        {
            if (store == null) return;
            var scene = menuMode ? null : CurrentScene();
            string name = menuMode ? "主菜单" : scene == null ? "—" : EngineModel.AsString(scene, "name");
            var menuData = menuMode ? EngineModel.AsObject(store.Project.ContainsKey("menu") ? store.Project["menu"] : null) : null;
            var menuNodes = menuData == null ? null : EngineModel.AsArray(menuData.ContainsKey("nodes") ? menuData["nodes"] : null);
            int nodes = menuMode
                ? menuNodes == null ? 0 : menuNodes.Count
                : scene == null ? 0 : EngineModel.Nodes(scene).Count;
            sceneStatus.Text = menuMode ? name + "  ·  menu  ·  " + nodes + " 个对象" : name + "  ·  " + sceneId + "  ·  " + nodes + " 个对象";
            var cell = viewport.HoverCell;
            cellStatus.Text = menuMode || cell.X < 0 ? "格 —" : "格 " + cell.X + ", " + cell.Y;
            zoomStatus.Text = Math.Round(viewport.Zoom * 100) + "%";
            revisionStatus.Text = "修订 " + store.Revision + (store.Dirty ? "  ● 未保存" : "  ✓ 已保存");
            Text = (store.Dirty ? "* " : "") + (menuMode ? "主菜单" : scene == null ? "场景" : name) + " — Abyss Engine";
            if (undoButton != null) undoButton.Enabled = store.CanUndo;
            if (redoButton != null) redoButton.Enabled = store.CanRedo;
            if (undoItem != null) undoItem.Enabled = store.CanUndo;
            if (redoItem != null) redoItem.Enabled = store.CanRedo;
            if (saveItem != null) saveItem.Enabled = true;
            if (playButton != null) playButton.Enabled = playServer == null;
            if (stopButton != null) stopButton.Enabled = playServer != null;
            if (playItem != null) playItem.Enabled = playServer == null;
            if (stopItem != null) stopItem.Enabled = playServer != null;
            viewportCaption.Text = menuMode ? "主菜单画布  ·  拖动按钮调整位置，角点调整尺寸" : "视口  ·  " + ToolLabel(viewport.Tool) + "  ·  拖入资源可在指针处创建对象";
        }

        private void UpdateChecks()
        {
            if (gridItem != null) gridItem.Checked = viewport.ShowGrid;
            if (snapItem != null) snapItem.Checked = viewport.Snap;
            if (darkItem != null) darkItem.Checked = settings.Theme != "Light";
            if (lightItem != null) lightItem.Checked = settings.Theme == "Light";
        }

        private static string ToolLabel(EditorTool tool)
        {
            switch (tool)
            {
                case EditorTool.Pan: return "平移";
                case EditorTool.Brush: return "瓦片画笔";
                case EditorTool.Rect: return "矩形瓦片";
                case EditorTool.Fill: return "区域填充";
                case EditorTool.Picker: return "吸管";
                case EditorTool.Erase: return "橡皮";
                default: return "选择";
            }
        }

        private void SetTool(EditorTool tool)
        {
            viewport.Tool = tool;
            var buttons = new Dictionary<EditorTool, ToolStripButton>
            {
                { EditorTool.Select, selectButton }, { EditorTool.Pan, panButton }, { EditorTool.Brush, brushButton },
                { EditorTool.Rect, rectButton }, { EditorTool.Fill, fillButton }, { EditorTool.Picker, pickerButton }, { EditorTool.Erase, eraseButton }
            };
            foreach (var pair in buttons)
                if (pair.Value != null) pair.Value.Checked = pair.Key == tool;
            UpdateStatus();
        }

        private void AddAtCenter(string type, string kind)
        {
            if (menuMode) return;
            var center = viewport.ToWorld(new Point(viewport.Width / 2, viewport.Height / 2));
            viewport.AddNode(type, kind, Math.Round(center.X / 32) * 32 + 16, Math.Round(center.Y / 32) * 32 + 16);
            hierarchy.Rebuild();
        }

        private void HandleAssetRequest(string spec)
        {
            if (spec == null) return;
            if (spec == "scene:new") { NewScene(); return; }
            if (spec == "scene:duplicate") { DuplicateScene(); return; }
            if (spec == "scene:delete") { DeleteScene(); return; }
            var parts = spec.Split('|');
            AddAtCenter(parts[0], parts.Length > 1 ? parts[1] : null);
        }

        private void EditTiles(Func<TileGrid, List<string>> edit)
        {
            var scene = CurrentScene();
            if (scene == null) return;
            try
            {
                var grid = new TileGrid(EngineModel.AsArray(EngineModel.AsObject(scene["base"])["tiles"]));
                var rows = edit(grid);
                viewport.SetTiles(rows);
            }
            catch (EngineValidationException error) { MessageBox.Show(this, error.Message, "无法修改地图"); }
        }

        private void Undo()
        {
            if (store.Undo()) { AfterHistory(); }
        }

        private void Redo()
        {
            if (store.Redo()) { AfterHistory(); }
        }

        private void AfterHistory()
        {
            viewport.Invalidate();
            hierarchy.Rebuild();
            inspector.Refresh_();
            assets.LoadProject(store, sceneId);
            UpdateStatus();
        }

        private void NewProject()
        {
            if (!ConfirmDiscard()) return;
            try
            {
                var project = CreateEmptyProject();
                LoadStore(project, null);
                projectPath = null;
                MessageBox.Show(this, "已创建空白工程。使用左侧调色板拖入道具、敌人或标记，或用画笔编辑瓦片。", "新建工程", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            catch (Exception error) { ShowError("无法新建工程", error); }
        }

        internal static Dictionary<string, object> CreateEmptyProject()
        {
            var project = EngineModel.Obj();
            project["schemaVersion"] = 1;
            project["name"] = "未命名场景工程";
            project["entry"] = "scene.main";
            var scene = EngineModel.Obj();
            scene["id"] = "scene.main";
            scene["name"] = "主场景";
            var baseObj = EngineModel.Obj();
            var tiles = new List<object>();
            tiles.Add("########################");
            for (int y = 0; y < 12; y++) tiles.Add("#AAAAAAAAAAAAAAAAAAAAAA#");
            tiles.Add("########################");
            baseObj["tiles"] = tiles;
            var rooms = EngineModel.Obj();
            rooms["A"] = "主房间";
            baseObj["rooms"] = rooms;
            baseObj["light"] = 1.0;
            baseObj["seed"] = 42;
            scene["base"] = baseObj;
            var nodes = EngineModel.Arr();
            nodes.Add(MakeAnchor("spawn", "玩家出生点", 4 * 32 + 16, 6 * 32 + 16));
            nodes.Add(MakeAnchor("exit", "场景出口", 20 * 32 + 16, 6 * 32 + 16));
            nodes.Add(MakeAnchor("entry", "入场位置", 4 * 32 + 16, 6 * 32 + 16));
            scene["nodes"] = nodes;
            project["scenes"] = new List<object> { scene };
            EngineModel.Validate(project);
            return project;
        }

        private static Dictionary<string, object> MakeAnchor(string role, string name, double x, double y)
        {
            var node = EngineModel.Node("anchor", name, x, y);
            EngineModel.AsObject(node["data"])["role"] = role;
            return node;
        }

        private void ImportGameMaps()
        {
            if (!ConfirmDiscard()) return;
            string mapData = Path.Combine(frontendDirectory, "js", "map-data.js");
            if (!File.Exists(mapData)) { MessageBox.Show(this, "未找到游戏地图数据：\n" + mapData, "无法导入"); return; }
            try
            {
                var snapshot = DocumentIO.Read(mapData);
                var project = GameMapImporter.Import(snapshot.Text, "深渊回响 · 场景工程");
                LoadStore(project, null);
                viewport.Fit();
                MessageBox.Show(this, "已导入 " + EngineModel.AsArray(store.Project["scenes"]).Count + " 个场景。\n地图、标记、道具、出生点和三个锚点均已转换。", "导入完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            catch (Exception error) { ShowError("导入失败", error); }
        }

        private void OpenProject()
        {
            if (!ConfirmDiscard()) return;
            using (var dialog = new OpenFileDialog { Title = "打开引擎工程", Filter = "Abyss 工程|*.json;*.abyss.json|所有文件|*.*", InitialDirectory = Directory.Exists(frontendDirectory) ? frontendDirectory : null })
            {
                if (dialog.ShowDialog(this) != DialogResult.OK) return;
                try
                {
                    var snapshot = DocumentIO.Read(dialog.FileName);
                    var parsed = EngineModel.ParseProject(snapshot.Text);
                    LoadStore(parsed, dialog.FileName);
                    viewport.Fit();
                }
                catch (Exception error) { ShowError("无法打开工程", error); }
            }
        }

        private void SaveProject(bool saveAs)
        {
            if (store == null) return;
            string path = projectPath;
            if (string.IsNullOrEmpty(path) || saveAs)
            {
                using (var dialog = new SaveFileDialog { Title = "保存引擎工程", Filter = "Abyss 工程|*.json|所有文件|*.*", FileName = "abyss-project.json", InitialDirectory = Directory.Exists(frontendDirectory) ? frontendDirectory : null })
                {
                    if (dialog.ShowDialog(this) != DialogResult.OK) return;
                    path = dialog.FileName;
                }
            }
            try
            {
                string json = EngineModel.Serialize(store.Project);
                string stamp = DocumentIO.WriteAtomic(path, json, TextEncodingKind.Utf8, "\n");
                projectPath = path;
                store.MarkSaved();
                UpdateStatus();
                MessageBox.Show(this, "工程已保存：\n" + path + "\n\n大小 " + Encoding.UTF8.GetByteCount(json) + " 字节。", "保存成功", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            catch (Exception error) { ShowError("保存失败，内存中的工程未受影响", error); }
        }

        private bool ConfirmDiscard()
        {
            if (store == null || !store.Dirty) return true;
            var choice = MessageBox.Show(this, "当前工程有未保存的修改，是否保存？", "未保存的修改", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
            if (choice == DialogResult.Cancel) return false;
            if (choice == DialogResult.Yes) { SaveProject(false); return !store.Dirty; }
            return true;
        }

        private void NewScene()
        {
            var project = CreateEmptyProject();
            var template = EngineModel.AsObject(EngineModel.AsArray(project["scenes"])[0]);
            string id = "scene." + DateTime.UtcNow.Ticks.ToString("x");
            var scene = (Dictionary<string, object>)EngineModel.Clone(template);
            scene["id"] = id;
            scene["name"] = "新建场景 " + (EngineModel.AsArray(store.Project["scenes"]).Count + 1);
            if (!CommitProject(delegate(Dictionary<string, object> p) { EngineModel.AsArray(p["scenes"]).Add(scene); })) return;
            SetScene(id);
        }

        private void DuplicateScene()
        {
            var scene = CurrentScene();
            if (scene == null) return;
            var copy = (Dictionary<string, object>)EngineModel.Clone(scene);
            copy["id"] = "scene." + DateTime.UtcNow.Ticks.ToString("x");
            copy["name"] = EngineModel.AsString(scene, "name") + " 副本";
            var markers = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var node in EngineModel.Nodes(copy))
            {
                string oldId = EngineModel.AsString(node, "id");
                string newId = EngineModel.Uid();
                node["id"] = newId;
                markers[oldId] = newId;
            }
            foreach (var node in EngineModel.Nodes(copy))
            {
                string parentId = EngineModel.AsString(node, "parentId"), anchorId = EngineModel.AsString(node, "anchorId");
                if (parentId != null && markers.ContainsKey(parentId)) node["parentId"] = markers[parentId];
                if (anchorId != null && markers.ContainsKey(anchorId)) node["anchorId"] = markers[anchorId];
            }
            if (!CommitProject(delegate(Dictionary<string, object> p) { EngineModel.AsArray(p["scenes"]).Add(copy); })) return;
            SetScene(EngineModel.AsString(copy, "id"));
        }

        private void DeleteScene()
        {
            if (EngineModel.AsArray(store.Project["scenes"]).Count <= 1) { MessageBox.Show(this, "工程至少需要保留一个场景。", "无法删除"); return; }
            var scene = CurrentScene();
            if (scene == null) return;
            if (MessageBox.Show(this, "删除场景“" + EngineModel.AsString(scene, "name") + "”？此操作可撤销。", "删除场景", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) return;
            string removed = sceneId;
            if (!CommitProject(delegate(Dictionary<string, object> p)
            {
                var scenes = EngineModel.AsArray(p["scenes"]);
                for (int i = scenes.Count - 1; i >= 0; i--)
                {
                    var s = scenes[i] as Dictionary<string, object>;
                    if (s != null && Object.Equals(EngineModel.AsString(s, "id"), removed)) scenes.RemoveAt(i);
                }
                if (Object.Equals(EngineModel.AsString(p, "entry"), removed)) p["entry"] = EngineModel.AsString(EngineModel.AsObject(scenes[0]), "id");
            })) return;
            SetScene(EngineModel.AsString(store.Project, "entry"));
        }

        private void SetEntryScene()
        {
            if (menuMode || string.IsNullOrEmpty(sceneId)) return;
            if (!CommitProject(delegate(Dictionary<string, object> p) { p["entry"] = sceneId; })) return;
            assets.LoadProject(store, sceneId);
            RefreshSceneBox();
            UpdateStatus();
        }

        private bool CommitProject(Action<Dictionary<string, object>> mutator)
        {
            try
            {
                if (!store.Commit(mutator)) return false;
                viewport.Invalidate();
                hierarchy.Rebuild();
                inspector.Refresh_();
                assets.LoadProject(store, sceneId);
                RefreshSceneBox();
                UpdateStatus();
                return true;
            }
            catch (EngineValidationException error)
            {
                MessageBox.Show(this, error.Message, "操作被拒绝", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return false;
            }
        }

        private void Play()
        {
            if (store == null) return;
            if (!Directory.Exists(Path.Combine(frontendDirectory, "js"))) { MessageBox.Show(this, "找不到游戏前端目录：\n" + frontendDirectory, "无法试玩"); return; }
            try
            {
                string bundle = EngineModel.Serialize(EngineModel.Bundle(store.Project));
                PlayServer server = new PlayServer(frontendDirectory, bundle);
                server.Start();
                playServer = server;
                Process.Start(server.Url);
                UpdateStatus();
            }
            catch (Exception error) { ShowError("无法启动试玩", error); }
        }

        private void StopPlay()
        {
            if (playServer == null) return;
            playServer.Dispose();
            playServer = null;
            UpdateStatus();
        }

        private void OpenWebEditor()
        {
            string path = Path.Combine(frontendDirectory, "editor.html");
            if (!File.Exists(path)) { MessageBox.Show(this, "找不到 editor.html", "无法打开"); return; }
            Process.Start(path);
        }

        private void ApplyTheme()
        {
            theme = EditorTheme.For(settings.Theme);
            theme.Apply(this);
            viewport.SetTheme(theme);
            hierarchy.SetTheme(theme);
            inspector.SetTheme(theme);
            assets.SetTheme(theme);
            theme.Apply(menu);
            theme.Apply(toolbar);
            theme.Apply(status);
            foreach (ToolStripItem item in menu.Items) ApplyMenuColors(item);
            UpdateChecks();
            UpdateStatus();
            Invalidate(true);
        }

        private static void ApplyMenuColors(ToolStripItem item)
        {
            var drop = item as ToolStripDropDownItem;
            if (drop == null) return;
            foreach (ToolStripItem child in drop.DropDownItems)
            {
                child.ForeColor = drop.DropDown.ForeColor;
                ApplyMenuColors(child);
            }
        }

        private void ShowAbout()
        {
            MessageBox.Show(this,
                "Abyss Engine 1.0\n\n原生 WinForms 场景编辑器（非 WebView）。\n" +
                "· 场景层级 / 视口 / 检视器 / 资源调色板\n" +
                "· 瓦片绘制（画笔、矩形、填充、吸管、橡皮）与行列增删\n" +
                "· 对象拖拽、缩放、撤销重做与工程校验\n" +
                "· 编译为游戏运行时并在浏览器试玩\n\n" +
                "快捷键：V 选择 · H 平移 · B 画笔 · R 矩形 · G 填充 · I 吸管 · E 橡皮\n" +
                "F 适合窗口 · Ctrl+Z/Y 撤销重做 · Ctrl+D 复制 · Delete 删除 · F5 试玩\n\n" +
                "依赖 Windows 与 .NET Framework 4.8。",
                "关于 Abyss Engine", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        private void ShowError(string title, Exception error)
        {
            MessageBox.Show(this, error.Message, title, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            if (ActiveControl is TextBoxBase || ActiveControl is NumericUpDown) return base.ProcessCmdKey(ref msg, keyData);
            if (!viewport.Focused)
            {
                if (keyData == Keys.Delete && viewport.SelectedId != null) { viewport.DeleteSelection(); return true; }
                if (keyData == Keys.F) { viewport.Fit(); UpdateStatus(); return true; }
                return base.ProcessCmdKey(ref msg, keyData);
            }
            if (keyData == Keys.Delete) { viewport.DeleteSelection(); return true; }
            if (keyData == Keys.V) { SetTool(EditorTool.Select); return true; }
            if (keyData == Keys.H) { SetTool(EditorTool.Pan); return true; }
            if (keyData == Keys.B) { SetTool(EditorTool.Brush); return true; }
            if (keyData == Keys.R) { SetTool(EditorTool.Rect); return true; }
            if (keyData == Keys.G) { SetTool(EditorTool.Fill); return true; }
            if (keyData == Keys.I) { SetTool(EditorTool.Picker); return true; }
            if (keyData == Keys.E) { SetTool(EditorTool.Erase); return true; }
            if (keyData == Keys.F) { viewport.Fit(); UpdateStatus(); return true; }
            if (keyData == Keys.Left) { viewport.MoveSelection(-1, 0); return true; }
            if (keyData == Keys.Right) { viewport.MoveSelection(1, 0); return true; }
            if (keyData == Keys.Up) { viewport.MoveSelection(0, -1); return true; }
            if (keyData == Keys.Down) { viewport.MoveSelection(0, 1); return true; }
            return base.ProcessCmdKey(ref msg, keyData);
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!ConfirmDiscard()) { e.Cancel = true; base.OnFormClosing(e); return; }
            StopPlay();
            Rectangle bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            if (bounds.Width >= MinimumSize.Width && bounds.Height >= MinimumSize.Height)
            {
                settings.WindowWidth = bounds.Width;
                settings.WindowHeight = bounds.Height;
            }
            settings.Maximized = WindowState == FormWindowState.Maximized;
            settings.ProjectPath = frontendDirectory;
            try { settings.Save(settingsDirectory); }
            catch (Exception error) { ShowError("设置未能保存", error); }
            base.OnFormClosing(e);
        }
    }
}
