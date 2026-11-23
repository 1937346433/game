using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.Windows.Forms;

namespace AbyssCode
{
    /// <summary>检视器：编辑场景、对象与组件的属性。所有写入都走可撤销事务。</summary>
    public sealed class EngineInspector : UserControl
    {
        private readonly Panel scroll = new Panel { Dock = DockStyle.Fill, AutoScroll = true };
        private readonly TableLayoutPanel body = new TableLayoutPanel { Dock = DockStyle.Top, ColumnCount = 1, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink };
        private EngineStore store;
        private string sceneId;
        private string nodeId;
        private bool menuMode;
        private EditorTheme theme = EditorTheme.For("Dark");        private bool building;

        public event EventHandler Changed;
        internal bool IsMenu { get { return menuMode; } }

        public EngineInspector()
        {
            body.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            scroll.Controls.Add(body);
            Controls.Add(scroll);
        }

        public void SetTheme(EditorTheme value) { theme = value; theme.Apply(this); body.BackColor = theme.Background; Rebuild(); }

        public void Attach(EngineStore engineStore, string scene)
        {
            store = engineStore;
            sceneId = scene;
            menuMode = false;
            nodeId = null;
            Rebuild();
        }

        public void AttachMenu(EngineStore engineStore)
        {
            store = engineStore;
            sceneId = null;
            menuMode = true;
            nodeId = null;
            Rebuild();
        }

        public void Select(string id) { nodeId = id; Rebuild(); }

        public void Refresh_() { Rebuild(); }

        private Dictionary<string, object> Scene()
        {
            if (store == null) return null;
            if (menuMode)
            {
                var menu = EngineModel.AsObject(store.Project.ContainsKey("menu") ? store.Project["menu"] : null);
                return menu == null ? null : new Dictionary<string, object> { { "nodes", menu["nodes"] } };
            }
            foreach (var item in EngineModel.AsArray(store.Project["scenes"]))
            {
                var scene = item as Dictionary<string, object>;
                if (scene != null && Object.Equals(EngineModel.AsString(scene, "id"), sceneId)) return scene;
            }
            return null;
        }

        private Dictionary<string, object> Node()
        {
            var scene = Scene();
            return scene == null || nodeId == null ? null : EngineModel.ById(scene, nodeId);
        }

        private void CommitProject(Action<Dictionary<string, object>> mutator)
        {
            if (store == null) return;
            try
            {
                if (store.Commit(mutator))
                {
                    if (Changed != null) Changed(this, EventArgs.Empty);
                    BeginInvoke((Action)Rebuild);
                }
            }
            catch (EngineValidationException error)
            {
                MessageBox.Show(this, error.Message, "修改被拒绝", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                BeginInvoke((Action)Rebuild);
            }
        }

        private void Commit(Action<Dictionary<string, object>> mutator)
        {
            if (store == null) return;
            try
            {
                if (store.Commit(delegate(Dictionary<string, object> project)
                {
                    if (menuMode)
                    {
                        var menu = EngineModel.AsObject(project.ContainsKey("menu") ? project["menu"] : null);
                        if (menu == null) throw new EngineValidationException("主菜单尚未初始化");
                        mutator(new Dictionary<string, object> { { "nodes", menu["nodes"] } });
                        return;
                    }
                    Dictionary<string, object> target = null;
                    foreach (var item in EngineModel.AsArray(project["scenes"]))
                    {
                        var scene = item as Dictionary<string, object>;
                        if (scene != null && Object.Equals(EngineModel.AsString(scene, "id"), sceneId)) { target = scene; break; }
                    }
                    if (target == null) throw new EngineValidationException("场景不存在");
                    mutator(target);
                }))
                {
                    if (Changed != null) Changed(this, EventArgs.Empty);
                    BeginInvoke((Action)Rebuild);
                }
            }
            catch (EngineValidationException error)
            {
                MessageBox.Show(this, error.Message, "修改被拒绝", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                BeginInvoke((Action)Rebuild);
            }
        }

        #region 行构造
        private void Clear()
        {
            body.SuspendLayout();
            var children = new List<Control>();
            foreach (Control control in body.Controls) children.Add(control);
            foreach (Control control in children) { body.Controls.Remove(control); control.Dispose(); }
            body.RowStyles.Clear();
            body.RowCount = 0;
            body.ResumeLayout();
        }

        private void Header(string text)
        {
            var label = new Label { Text = text, AutoSize = true, Font = new Font(Font, FontStyle.Bold), Padding = new Padding(2, 10, 0, 4), ForeColor = theme.Accent };
            body.Controls.Add(label);
        }

        private void Note(string text)
        {
            var label = new Label { Text = text, AutoSize = true, MaximumSize = new Size(280, 0), ForeColor = theme.Muted, Padding = new Padding(2, 2, 0, 6) };
            body.Controls.Add(label);
        }

        private void Row(string label, Control editor)
        {
            var table = new TableLayoutPanel { ColumnCount = 2, AutoSize = true, Dock = DockStyle.Top, Margin = new Padding(0, 1, 0, 1) };
            table.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 78));
            table.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            var caption = new Label { Text = label, AutoSize = true, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(0, 5, 0, 0), ForeColor = theme.Foreground };
            editor.Dock = DockStyle.Fill;
            editor.Margin = new Padding(0, 2, 2, 2);
            table.Controls.Add(caption, 0, 0);
            table.Controls.Add(editor, 1, 0);
            body.Controls.Add(table);
        }

        private TextBox TextField(string value, Action<string> apply, bool multiline)
        {
            var box = new TextBox { Text = value ?? "", Multiline = multiline, Height = multiline ? 56 : 23, ScrollBars = multiline ? ScrollBars.Vertical : ScrollBars.None };
            EventHandler commit = delegate { if (!building) apply(box.Text); };
            box.Leave += commit;
            box.KeyDown += delegate(object sender, KeyEventArgs e)
            {
                if (!multiline && e.KeyCode == Keys.Enter) { apply(box.Text); e.SuppressKeyPress = true; }
                if (multiline && e.Control && e.KeyCode == Keys.Enter) { apply(box.Text); e.SuppressKeyPress = true; }
            };
            return box;
        }

        private NumericUpDown NumberField(double value, double min, double max, decimal step, Action<double> apply)
        {
            var box = new NumericUpDown { DecimalPlaces = 2, Minimum = (decimal)min, Maximum = (decimal)max, Increment = step, Value = (decimal)Math.Max(min, Math.Min(max, value)) };
            box.Leave += delegate { if (!building) apply((double)box.Value); };
            box.KeyDown += delegate(object sender, KeyEventArgs e) { if (e.KeyCode == Keys.Enter) { apply((double)box.Value); e.SuppressKeyPress = true; } };
            return box;
        }

        private CheckBox CheckField(bool value, Action<bool> apply)
        {
            var box = new CheckBox { Checked = value, AutoSize = true };
            box.CheckedChanged += delegate { if (!building) apply(box.Checked); };
            return box;
        }

        private sealed class ComboOption
        {
            public readonly string Text;
            public readonly string Value;
            public ComboOption(string text, string value) { Text = text; Value = value; }
            public override string ToString() { return Text; }
        }

        private ComboBox ComboField(string[] options, string value, Action<string> apply)
        {
            var labels = new string[options.Length];
            for (int i = 0; i < options.Length; i++) labels[i] = options[i];
            return ComboField(labels, options, value, apply);
        }

        private ComboBox ComboField(string[] labels, string[] values, string value, Action<string> apply)
        {
            var box = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList };
            int selected = -1;
            for (int i = 0; i < labels.Length; i++)
            {
                box.Items.Add(new ComboOption(labels[i], values[i]));
                if (values[i] == value) selected = i;
            }
            if (selected < 0 && box.Items.Count > 0) selected = 0;
            box.SelectedIndex = selected;
            box.SelectedIndexChanged += delegate
            {
                var option = box.SelectedItem as ComboOption;
                if (!building && option != null) apply(option.Value);
            };
            return box;
        }

        private Control ColorField(string value, Action<string> apply)
        {
            var panel = new FlowLayoutPanel { AutoSize = true, WrapContents = false, Margin = Padding.Empty };
            var swatch = new Panel { Width = 26, Height = 22, BackColor = SafeColor(value), BorderStyle = BorderStyle.FixedSingle };
            var hex = new TextBox { Width = 80, Text = value ?? "" };
            hex.Leave += delegate { if (!building) { apply(hex.Text); swatch.BackColor = SafeColor(hex.Text); } };
            var pick = new Button { Text = "…", Width = 26, Height = 23 };
            pick.Click += delegate
            {
                using (var dialog = new ColorDialog { Color = swatch.BackColor, FullOpen = true })
                    if (dialog.ShowDialog(this) == DialogResult.OK) { string html = "#" + dialog.Color.R.ToString("x2") + dialog.Color.G.ToString("x2") + dialog.Color.B.ToString("x2"); hex.Text = html; swatch.BackColor = dialog.Color; apply(html); }
            };
            panel.Controls.Add(swatch); panel.Controls.Add(hex); panel.Controls.Add(pick);
            return panel;
        }

        private static Color SafeColor(string html)
        {
            try { return string.IsNullOrEmpty(html) ? Color.Gray : ColorTranslator.FromHtml(html); }
            catch { return Color.Gray; }
        }
        #endregion

        private void Rebuild()
        {
            if (building) return;
            building = true;
            try
            {
                body.SuspendLayout();
                Clear();
                var scene = Scene();
                if (scene == null) { Note("没有打开的场景"); return; }
                var node = Node();
                if (node == null) BuildScene(scene);
                else BuildNode(scene, node);
            }
            finally
            {
                body.ResumeLayout();
                building = false;
            }
        }

        private void BuildScene(Dictionary<string, object> scene)
        {
            if (menuMode)
            {
                Header("主菜单");
                Note("选择层级中的菜单按钮，可编辑文字、位置、尺寸与样式。按钮动作固定为剧情、无尽回廊和设置。");
                return;
            }
            Header("场景");
            Note("未选择对象。点选视口或层级中的对象以编辑属性。");
            Row("场景名称", TextField(EngineModel.AsString(scene, "name"), delegate(string v)
            {
                if (string.IsNullOrWhiteSpace(v)) { Rebuild(); return; }
                Commit(delegate(Dictionary<string, object> s) { s["name"] = v; });
            }, false));
            Row("工程入口", CheckField(Object.Equals(EngineModel.AsString(store.Project, "entry"), sceneId), delegate(bool v)
            {
                if (!v) return;
                CommitProject(delegate(Dictionary<string, object> project) { project["entry"] = sceneId; });
            }));

            var baseObj = EngineModel.AsObject(scene["base"]);
            var nextLabels = new List<string> { "（无）" };
            var nextValues = new List<string> { "" };
            foreach (var item in EngineModel.AsArray(store.Project["scenes"]))
            {
                var other = item as Dictionary<string, object>;
                if (other != null)
                {
                    nextLabels.Add(EngineModel.AsString(other, "name"));
                    nextValues.Add(EngineModel.AsString(other, "id"));
                }
            }
            string next = EngineModel.AsString(baseObj, "next");
            Row("下一场景", ComboField(nextLabels.ToArray(), nextValues.ToArray(), next ?? "", delegate(string v)
            {
                Commit(delegate(Dictionary<string, object> s) { EngineModel.AsObject(s["base"])["next"] = string.IsNullOrEmpty(v) ? null : v; });
            }));
            Row("清场开门", CheckField(EngineModel.AsBool(baseObj, "gate"), delegate(bool v)
            {
                Commit(delegate(Dictionary<string, object> s) { EngineModel.AsObject(s["base"])["gate"] = v; });
            }));
            Row("环境光", NumberField(EngineModel.Num(baseObj, "light"), 0, 2, 0.05m, delegate(double v)
            {
                Commit(delegate(Dictionary<string, object> s) { EngineModel.AsObject(s["base"])["light"] = v; });
            }));
            Row("室外天光", CheckField(EngineModel.AsBool(baseObj, "outdoors"), delegate(bool v)
            {
                Commit(delegate(Dictionary<string, object> s) { EngineModel.AsObject(s["base"])["outdoors"] = v; });
            }));
            Row("天气", ComboField(new[] { "无", "雨后微风（室外）" }, new[] { "", "after-rain" }, EngineModel.AsString(baseObj, "weather") ?? "", delegate(string v)
            {
                Commit(delegate(Dictionary<string, object> s) { EngineModel.AsObject(s["base"])["weather"] = string.IsNullOrEmpty(v) ? null : v; });
            }));
            Row("楼层", NumberField(EngineModel.Num(baseObj, "floor"), 1, 99, 1, delegate(double v)
            {
                Commit(delegate(Dictionary<string, object> s) { EngineModel.AsObject(s["base"])["floor"] = (int)v; });
            }));
            Row("随机种子", NumberField(EngineModel.Num(baseObj, "seed"), 0, 4294967295, 1, delegate(double v)
            {
                Commit(delegate(Dictionary<string, object> s) { EngineModel.AsObject(s["base"])["seed"] = (long)v; });
            }));
            Row("进入提示", TextField(EngineModel.AsString(baseObj, "label"), delegate(string v)
            {
                Commit(delegate(Dictionary<string, object> s) { EngineModel.AsObject(s["base"])["label"] = string.IsNullOrEmpty(v) ? null : v; });
            }, false));

            var tint = EngineModel.AsArray(baseObj["tint"]);
            for (int i = 0; i < 3; i++)
            {
                int index = i;
                string name = i == 0 ? "色调 R" : i == 1 ? "色调 G" : "色调 B";
                double value = tint != null && tint.Count > i ? EngineModel.Num(tint[i]) : 1;
                Row(name, NumberField(value, 0, 4, 0.02m, delegate(double v)
                {
                    Commit(delegate(Dictionary<string, object> s)
                    {
                        var b = EngineModel.AsObject(s["base"]);
                        var current = EngineModel.AsArray(b["tint"]);
                        if (current == null) current = new List<object> { 1.0, 1.0, 1.0 };
                        while (current.Count < 3) current.Add(1.0);
                        current[index] = v;
                        b["tint"] = current;
                    });
                }));
            }

            var rooms = EngineModel.AsObject(baseObj["rooms"]);
            var tiles = new TileGrid(EngineModel.AsArray(baseObj["tiles"]));
            var letters = new SortedSet<char>();
            for (int y = 0; y < tiles.Height; y++)
                for (int x = 0; x < tiles.Width; x++)
                {
                    char c = tiles.At(x, y);
                    if (TileGrid.IsRegion(c)) letters.Add(c);
                }
            if (letters.Count > 0) Header("房间命名");
            foreach (char letter in letters)
            {
                string key = letter.ToString();
                string current = rooms != null && rooms.ContainsKey(key) ? EngineModel.AsString(rooms, key) : null;
                Row("区域 " + key, TextField(current, delegate(string v)
                {
                    Commit(delegate(Dictionary<string, object> s)
                    {
                        var b = EngineModel.AsObject(s["base"]);
                        var map = EngineModel.AsObject(b["rooms"]);
                        if (map == null) { map = EngineModel.Obj(); b["rooms"] = map; }
                        map[key] = string.IsNullOrEmpty(v) ? key : v;
                    });
                }, false));
            }
            Note("提示：gizmo 拖拽、瓦片绘制与属性修改都进入同一撤销栈。导出运行包后可在游戏内试玩。");
        }

        private void BuildNode(Dictionary<string, object> scene, Dictionary<string, object> node)
        {
            string type = EngineModel.AsString(node, "type");
            Header("对象 · " + TypeLabel(type));
            Row("名称", TextField(EngineModel.AsString(node, "name"), delegate(string v)
            {
                if (string.IsNullOrWhiteSpace(v)) { Rebuild(); return; }
                Commit(delegate(Dictionary<string, object> s) { EngineModel.ById(s, nodeId)["name"] = v; });
            }, false));
            if (!menuMode)
            {
                Row("启用", CheckField(!EngineModel.IsBool(node, "enabled") || (bool)node["enabled"], delegate(bool v)
                {
                    Commit(delegate(Dictionary<string, object> s) { EngineModel.ById(s, nodeId)["enabled"] = v; });
                }));
                Row("锁定", CheckField(EngineModel.IsBool(node, "locked") && (bool)node["locked"], delegate(bool v)
                {
                    Commit(delegate(Dictionary<string, object> s) { EngineModel.ById(s, nodeId)["locked"] = v; });
                }));
            }
            Row("X", NumberField(EngineModel.Num(node, "x"), -20000, 20000, 1, delegate(double v)
            {
                Commit(delegate(Dictionary<string, object> s) { EngineModel.ById(s, nodeId)["x"] = v; });
            }));
            Row("Y", NumberField(EngineModel.Num(node, "y"), -20000, 20000, 1, delegate(double v)
            {
                Commit(delegate(Dictionary<string, object> s) { EngineModel.ById(s, nodeId)["y"] = v; });
            }));
            if (type == "prop" || type == "ui")
            {
                Row("宽度", NumberField(EngineModel.Num(node, "width"), 1, 4096, 1, delegate(double v)
                {
                    Commit(delegate(Dictionary<string, object> s) { EngineModel.ById(s, nodeId)["width"] = v; });
                }));
                Row("高度", NumberField(EngineModel.Num(node, "height"), 1, 4096, 1, delegate(double v)
                {
                    Commit(delegate(Dictionary<string, object> s) { EngineModel.ById(s, nodeId)["height"] = v; });
                }));
            }
            Row("旋转", NumberField(EngineModel.Num(node, "rotation"), -3600, 3600, 5, delegate(double v)
            {
                Commit(delegate(Dictionary<string, object> s) { EngineModel.ById(s, nodeId)["rotation"] = v; });
            }));
            Row("层级", NumberField(EngineModel.Num(node, "layer"), -1000, 1000, 1, delegate(double v)
            {
                Commit(delegate(Dictionary<string, object> s) { EngineModel.ById(s, nodeId)["layer"] = (int)v; });
            }));

            var groupLabels = new List<string> { "（无）" };
            var groupValues = new List<string> { "" };
            var markerLabels = new List<string> { "（无）" };
            var markerValues = new List<string> { "" };
            foreach (var other in EngineModel.Nodes(scene))
            {
                string otherType = EngineModel.AsString(other, "type");
                if (otherType == "group")
                {
                    groupLabels.Add(EngineModel.AsString(other, "name"));
                    groupValues.Add(EngineModel.AsString(other, "id"));
                }
                if (otherType == "marker")
                {
                    var markerData = EngineModel.AsObject(other["data"]);
                    string key = markerData == null ? null : EngineModel.AsString(markerData, "key");
                    markerLabels.Add(string.IsNullOrEmpty(key) ? EngineModel.AsString(other, "name") : key);
                    markerValues.Add(EngineModel.AsString(other, "id"));
                }
            }
            if (!menuMode && type != "group")
                Row("父分组", ComboField(groupLabels.ToArray(), groupValues.ToArray(), EngineModel.AsString(node, "parentId") ?? "", delegate(string v)
                {
                    Commit(delegate(Dictionary<string, object> s) { EngineModel.ById(s, nodeId)["parentId"] = string.IsNullOrEmpty(v) ? null : v; });
                }));
            if (!menuMode && (type == "prop" || type == "spawn"))
                Row("绑定标记", ComboField(markerLabels.ToArray(), markerValues.ToArray(), EngineModel.AsString(node, "anchorId") ?? "", delegate(string v)
                {
                    Commit(delegate(Dictionary<string, object> s) { EngineModel.ById(s, nodeId)["anchorId"] = string.IsNullOrEmpty(v) ? null : v; });
                }));

            var data = EngineModel.AsObject(node["data"]);
            if (type == "marker")
                Row("标记键", TextField(EngineModel.AsString(data, "key"), delegate(string v)
                {
                    if (string.IsNullOrWhiteSpace(v)) { Rebuild(); return; }
                    Commit(delegate(Dictionary<string, object> s) { EngineModel.AsObject(EngineModel.ById(s, nodeId)["data"])["key"] = v; });
                }, false));
            if (type == "ui" && !menuMode)
                Row("界面类型", ComboField(new[] { "builtin", "panel", "text", "button" }, EngineModel.AsString(data, "kind"), delegate(string v)
                {
                    Commit(delegate(Dictionary<string, object> s) { EngineModel.AsObject(EngineModel.ById(s, nodeId)["data"])["kind"] = v; });
                }));

            var components = EngineModel.AsObject(node["components"]);
            foreach (var key in new List<string>(components.Keys))
                BuildComponent(node, key, EngineModel.AsObject(components[key]));

            var missingLabels = new List<string> { "（选择组件）" };
            var missingValues = new List<string> { "" };
            if (!menuMode)
                foreach (var spec in EngineModel.ComponentsByName)
                    if (!components.ContainsKey(spec.Key) && spec.Value.Types.Contains(type))
                    {
                        missingLabels.Add(spec.Value.Label);
                        missingValues.Add(spec.Key);
                    }
            if (missingValues.Count > 1)
                Row("添加组件", ComboField(missingLabels.ToArray(), missingValues.ToArray(), "", delegate(string v)
                {
                    if (string.IsNullOrEmpty(v)) return;
                    var defaults = (Dictionary<string, object>)EngineModel.Clone(EngineModel.ComponentsByName[v].Defaults);
                    Commit(delegate(Dictionary<string, object> s) { EngineModel.AsObject(EngineModel.ById(s, nodeId)["components"])[v] = defaults; });
                    Rebuild();
                }));
        }

        private void BuildComponent(Dictionary<string, object> node, string key, Dictionary<string, object> component)
        {
            Header(EngineModel.ComponentsByName.ContainsKey(key) ? EngineModel.ComponentsByName[key].Label : key);
            Action<string, object> set = delegate(string field, object value)
            {
                Commit(delegate(Dictionary<string, object> s)
                {
                    var comps = EngineModel.AsObject(EngineModel.ById(s, nodeId)["components"]);
                    var target = EngineModel.AsObject(comps[key]);
                    target[field] = value;
                });
            };

            if (key == "Appearance")
            {
                Row("样式", ComboField(EngineModel.Kinds, EngineModel.AsString(component, "kind"), delegate(string v) { set("kind", v); }));
                if (EngineModel.AsString(component, "kind") == "chest")
                {
                    Row("箱子款式", ComboField(EngineModel.ChestStyleLabels, EngineModel.ChestStyles, EngineModel.AsString(component, "chestStyle") ?? "oak", delegate(string v) { set("chestStyle", v); }));
                    Row("取空条件", TextField(EngineModel.AsString(component, "emptyIf"), delegate(string v) { set("emptyIf", v ?? ""); }, false));
                    Row("高度 (0 自动)", NumberField(component.ContainsKey("height") ? EngineModel.Num(component, "height") : 0, 0, 512, 1, delegate(double v) { set("height", v); }));
                }
                else
                {
                    Row("颜色", ColorField(EngineModel.AsString(component, "color"), delegate(string v) { set("color", v); }));
                    Row("高度", NumberField(component.ContainsKey("height") ? EngineModel.Num(component, "height") : 24, 0, 512, 1, delegate(double v) { set("height", v); }));
                }
            }
            else if (key == "Collision")
            {
                Row("阻挡", CheckField(EngineModel.AsBool(component, "solid"), delegate(bool v) { set("solid", v); }));
                Row("收缩", NumberField(EngineModel.Num(component, "pad"), 0, 16, 0.1m, delegate(double v) { set("pad", v); }));
                Row("条件", TextField(EngineModel.AsString(component, "condition"), delegate(string v) { set("condition", v ?? ""); }, false));
            }
            else if (key == "PointLight")
            {
                Row("发光", CheckField(EngineModel.AsBool(component, "enabled"), delegate(bool v) { set("enabled", v); }));
            }
            else if (key == "Spawn")
            {
                Row("敌人", ComboField(EngineModel.Enemies, EngineModel.AsString(component, "kind"), delegate(string v) { set("kind", v); }));
                Row("条件", TextField(EngineModel.AsString(component, "condition"), delegate(string v) { set("condition", v ?? ""); }, false));
            }
            else if (key == "UIStyle")
            {
                Row("背景", ColorField(EngineModel.AsString(component, "background"), delegate(string v) { set("background", v); }));
                Row("文字色", ColorField(EngineModel.AsString(component, "color"), delegate(string v) { set("color", v); }));
                Row("字号", NumberField(EngineModel.Num(component, "fontSize"), 8, 96, 1, delegate(double v) { set("fontSize", v); }));
                Row("透明度", NumberField(EngineModel.Num(component, "opacity"), 0, 1, 0.05m, delegate(double v) { set("opacity", v); }));
                Row("圆角", NumberField(EngineModel.Num(component, "borderRadius"), 0, 200, 1, delegate(double v) { set("borderRadius", v); }));
            }
            else if (key == "Text")
            {
                Row("文本", TextField(EngineModel.AsString(component, "text"), delegate(string v) { set("text", v ?? ""); }, true));
            }
            else if (key == "Action")
            {
                Row("提示", TextField(EngineModel.AsString(component, "message"), delegate(string v) { set("message", v ?? ""); }, false));
            }

            if (!menuMode || (key != "Text" && key != "UIStyle"))
            {
                var remove = new Button { Text = "移除组件", AutoSize = true, FlatStyle = FlatStyle.Flat };
                remove.Click += delegate
                {
                    Commit(delegate(Dictionary<string, object> s)
                    {
                        EngineModel.AsObject(EngineModel.ById(s, nodeId)["components"]).Remove(key);
                    });
                };
                body.Controls.Add(remove);
            }
        }

        private static string TypeLabel(string type)
        {
            switch (type)
            {
                case "group": return "分组";
                case "prop": return "道具";
                case "spawn": return "敌人出生点";
                case "marker": return "标记点";
                case "anchor": return "锚点";
                case "ui": return "界面对象";
                default: return type;
            }
        }
    }
}
