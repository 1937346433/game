using System;
using System.Collections.Generic;
using System.Drawing;
using System.Windows.Forms;

namespace AbyssCode
{
    /// <summary>资源面板：场景列表、可拖入视口的对象调色板与瓦片画笔。</summary>
    public sealed class EngineAssets : UserControl
    {
        private readonly ListBox scenes = new ListBox { Dock = DockStyle.Top, Height = 84, IntegralHeight = false, BorderStyle = BorderStyle.FixedSingle };
        private readonly FlowLayoutPanel palette = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoScroll = true, Padding = new Padding(2) };
        private EngineStore store;
        private string currentSceneId;
        private bool updating;
        private EditorTheme theme = EditorTheme.For("Dark");

        public event Action<string> SceneSelected;
        public event Action<string> AssetRequested;
        public event Action<string, char> TileSelected;

        public char ActiveTile { get; private set; }
        public string CurrentSceneId { get { return currentSceneId; } }

        public EngineAssets()
        {
            var sceneTools = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true };
            sceneTools.Controls.Add(Button("新建场景", delegate { RequestScene("new"); }));
            sceneTools.Controls.Add(Button("复制场景", delegate { RequestScene("duplicate"); }));
            sceneTools.Controls.Add(Button("删除场景", delegate { RequestScene("delete"); }));
            var sceneCaption = Caption("场景");
            Controls.Add(palette);
            Controls.Add(sceneTools);
            Controls.Add(scenes);
            Controls.Add(sceneCaption);
            scenes.SelectedIndexChanged += delegate
            {
                if (updating || scenes.SelectedIndex < 0) return;
                var item = scenes.SelectedItem as SceneItem;
                if (item != null && item.Id != currentSceneId) { currentSceneId = item.Id; if (SceneSelected != null) SceneSelected(item.Id); }
            };
            BuildPalette();
        }

        private sealed class SceneItem
        {
            public string Id;
            public string Label;
            public bool Entry;
            public override string ToString() { return (Entry ? "★ " : "   ") + Label; }
        }

        private static Label Caption(string text)
        {
            return new Label { Text = text, Dock = DockStyle.Top, AutoSize = false, Height = 24, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(4, 0, 0, 0), Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Bold) };
        }

        private static Button Button(string text, Action action)
        {
            var button = new Button { Text = text, AutoSize = true, FlatStyle = FlatStyle.Flat, Margin = new Padding(1) };
            button.Click += delegate { action(); };
            return button;
        }

        private void RequestScene(string action) { if (AssetRequested != null) AssetRequested("scene:" + action); }

        public void SetTheme(EditorTheme value)
        {
            theme = value;
            theme.Apply(this);
            scenes.BackColor = theme.Background;
            scenes.ForeColor = theme.Foreground;
            palette.BackColor = theme.Surface;
            RebuildPaletteColors();
        }

        public void LoadProject(EngineStore engineStore, string sceneId)
        {
            store = engineStore;
            currentSceneId = sceneId;
            updating = true;
            try
            {
                scenes.Items.Clear();
                if (store != null)
                {
                    string entry = EngineModel.AsString(store.Project, "entry");
                    foreach (var item in EngineModel.AsArray(store.Project["scenes"]))
                    {
                        var scene = item as Dictionary<string, object>;
                        if (scene == null) continue;
                        string id = EngineModel.AsString(scene, "id");
                        scenes.Items.Add(new SceneItem { Id = id, Label = EngineModel.AsString(scene, "name") + "  ·  " + id, Entry = id == entry });
                        if (id == sceneId) scenes.SelectedIndex = scenes.Items.Count - 1;
                    }
                }
            }
            finally { updating = false; }
        }

        public void SelectScene(string id)
        {
            currentSceneId = id;
            updating = true;
            try
            {
                for (int i = 0; i < scenes.Items.Count; i++)
                {
                    var item = scenes.Items[i] as SceneItem;
                    if (item != null && item.Id == id) { scenes.SelectedIndex = i; break; }
                }
            }
            finally { updating = false; }
        }

        private void BuildPalette()
        {
            AddHeader("道具");
            foreach (string kind in EngineModel.Kinds) AddAsset(PropLabel(kind), "prop|" + kind);
            AddHeader("敌人");
            foreach (string kind in EngineModel.Enemies) AddAsset(EnemyLabel(kind), "spawn|" + kind);
            AddHeader("标记与结构");
            AddAsset("标记点", "marker|");
            AddAsset("分组", "group|");
            AddHeader("界面");
            AddAsset("文本", "ui|text");
            AddAsset("面板", "ui|panel");
            AddAsset("按钮", "ui|button");
            AddHeader("瓦片画笔");
            foreach (char c in new[] { '#', '.', ' ', 'A', 'B', 'C' }) AddTile(c);
        }

        private void AddHeader(string text)
        {
            var label = new Label { Text = text, AutoSize = true, Width = 220, Padding = new Padding(2, 8, 0, 2), Font = new Font("Microsoft YaHei UI", 8.5f, FontStyle.Bold) };
            label.Tag = "header";
            palette.Controls.Add(label);
            palette.SetFlowBreak(label, true);
        }

        private void AddAsset(string text, string spec)
        {
            var button = new Button { Text = text, AutoSize = true, FlatStyle = FlatStyle.Flat, Margin = new Padding(2), Tag = spec };
            button.MouseDown += delegate(object sender, MouseEventArgs e)
            {
                if (e.Button != MouseButtons.Left) return;
                var data = new DataObject();
                data.SetData("AbyssAsset", spec);
                DoDragDrop(data, DragDropEffects.Copy);
            };
            button.MouseDoubleClick += delegate { if (AssetRequested != null) AssetRequested(spec); };
            palette.Controls.Add(button);
        }

        private void AddTile(char c)
        {
            var button = new Button { Text = c == ' ' ? "虚空" : c.ToString(), Width = 46, Height = 28, FlatStyle = FlatStyle.Flat, Margin = new Padding(2), Tag = "tile:" + c };
            button.Click += delegate
            {
                ActiveTile = c;
                if (TileSelected != null) TileSelected("tile", c);
                foreach (Control control in palette.Controls)
                {
                    var other = control as Button;
                    if (other != null && other.Tag is string && ((string)other.Tag).StartsWith("tile:")) other.FlatAppearance.BorderSize = other == button ? 2 : 1;
                }
            };
            palette.Controls.Add(button);
        }

        private void RebuildPaletteColors()
        {
            foreach (Control control in palette.Controls)
            {
                control.BackColor = control is Button ? theme.Surface : theme.Surface;
                control.ForeColor = theme.Foreground;
            }
        }

        private static string PropLabel(string kind)
        {
            switch (kind)
            {
                case "crate": return "木箱";
                case "chest": return "道具箱 · A–E";
                case "barrel": return "木桶";
                case "desk": return "书桌";
                case "shelf": return "书架";
                case "lamp": return "壁灯";
                case "pillar": return "石柱";
                case "rubble": return "碎石";
                case "blood": return "血迹";
                case "door": return "门";
                case "stele": return "石碑";
                case "altar": return "祭坛";
                case "sigil": return "法阵";
                case "urn": return "陶罐";
                case "planter": return "盆栽";
                case "sack": return "麻袋";
                case "books": return "旧书堆";
                case "rug": return "旧地毯";
                case "banner": return "挂毯";
                case "tree": return "老树";
                case "bush": return "灌木";
                case "well": return "石井";
                case "bench": return "长椅";
                case "house": return "瓦顶民居";
                default: return kind;
            }
        }

        private static string EnemyLabel(string kind)
        {
            switch (kind)
            {
                case "slime": return "史莱姆";
                case "crawler": return "爬行者";
                case "shooter": return "射手";
                default: return kind;
            }
        }
    }
}
