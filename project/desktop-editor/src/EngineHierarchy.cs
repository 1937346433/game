using System;
using System.Collections.Generic;
using System.Drawing;
using System.Windows.Forms;

namespace AbyssCode
{
    /// <summary>场景层级面板：按父子关系显示对象，支持选择与类型标记。</summary>
    public sealed class EngineHierarchy : UserControl
    {
        private readonly TreeView tree = new TreeView { Dock = DockStyle.Fill, BorderStyle = BorderStyle.None, HideSelection = false, ShowLines = true, ShowRootLines = true, FullRowSelect = true };
        private readonly TextBox filter = new TextBox { Dock = DockStyle.Top };
        private EngineStore store;
        private string sceneId;
        private string selectedId;
        private bool menuMode;
        private bool building;

        public event EventHandler SelectionChanged;
        public string SelectedId { get { return selectedId; } }
        public bool IsMenu { get { return menuMode; } }
        internal int VisibleNodeCount { get { return tree.GetNodeCount(false); } }

        public EngineHierarchy()
        {
            var tools = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, Padding = new Padding(0, 0, 0, 4) };
            var addGroup = SmallButton("＋ 分组", delegate { AddRequested("group", null); });
            var addProp = SmallButton("＋ 道具", delegate { AddRequested("prop", null); });
            var addSpawn = SmallButton("＋ 敌人", delegate { AddRequested("spawn", null); });
            tools.Controls.Add(addGroup);
            tools.Controls.Add(addProp);
            tools.Controls.Add(addSpawn);
            filter.Text = "";
            var hint = new Label { Text = "筛选对象…", AutoSize = true, ForeColor = Color.Gray };
            hint.Visible = false;
            filter.TextChanged += delegate { Rebuild(); };
            Controls.Add(tree);
            Controls.Add(filter);
            Controls.Add(tools);
            tree.AfterSelect += delegate
            {
                if (building || tree.SelectedNode == null) return;
                var tag = tree.SelectedNode.Tag as string;
                if (tag != selectedId) { selectedId = tag; if (SelectionChanged != null) SelectionChanged(this, EventArgs.Empty); }
            };
        }

        public event Action<string, string> AddRequestedEvent;
        private void AddRequested(string type, string kind) { if (AddRequestedEvent != null) AddRequestedEvent(type, kind); }

        private static Button SmallButton(string text, Action action)
        {
            var button = new Button { Text = text, AutoSize = true, FlatStyle = FlatStyle.Flat, Margin = new Padding(0, 0, 4, 0), Padding = new Padding(2, 0, 2, 0) };
            button.Click += delegate { action(); };
            return button;
        }

        public void SetTheme(EditorTheme theme) { theme.Apply(this); tree.BackColor = theme.Background; tree.ForeColor = theme.Foreground; filter.BackColor = theme.Surface; filter.ForeColor = theme.Foreground; }

        public void Attach(EngineStore engineStore, string id)
        {
            store = engineStore;
            sceneId = id;
            menuMode = false;
            selectedId = null;
            Rebuild();
        }

        public void AttachMenu(EngineStore engineStore)
        {
            store = engineStore;
            sceneId = null;
            menuMode = true;
            selectedId = null;
            Rebuild();
        }

        public void Select(string id)
        {
            selectedId = id;
            if (id == null) { tree.SelectedNode = null; return; }
            var node = FindNode(tree.Nodes, id);
            if (node != null) { building = true; tree.SelectedNode = node; building = false; }
        }

        private static TreeNode FindNode(TreeNodeCollection nodes, string id)
        {
            foreach (TreeNode n in nodes)
            {
                if (Object.Equals(n.Tag, id)) return n;
                var found = FindNode(n.Nodes, id);
                if (found != null) return found;
            }
            return null;
        }

        public void Rebuild()
        {
            tree.BeginUpdate();
            building = true;
            try
            {
                tree.Nodes.Clear();
                var scene = Scene();
                if (scene == null) return;
                var nodes = EngineModel.Nodes(scene);
                string query = filter.Text.Trim();
                var byId = new Dictionary<string, TreeNode>(StringComparer.Ordinal);
                var ordered = new List<Dictionary<string, object>>(nodes);
                ordered.Sort(delegate(Dictionary<string, object> a, Dictionary<string, object> b)
                {
                    int byLayer = EngineModel.Num(a, "layer").CompareTo(EngineModel.Num(b, "layer"));
                    return byLayer != 0 ? byLayer : StringComparer.OrdinalIgnoreCase.Compare(EngineModel.AsString(a, "name"), EngineModel.AsString(b, "name"));
                });
                foreach (var node in ordered)
                {
                    string name = EngineModel.AsString(node, "name");
                    if (query.Length > 0 && name.IndexOf(query, StringComparison.OrdinalIgnoreCase) < 0) continue;
                    var treeNode = new TreeNode(Label(node)) { Tag = EngineModel.AsString(node, "id") };
                    byId[EngineModel.AsString(node, "id")] = treeNode;
                }
                foreach (var pair in byId)
                {
                    var node = EngineModel.ById(scene, pair.Key);
                    string parentId = EngineModel.AsString(node, "parentId");
                    string anchorId = EngineModel.AsString(node, "anchorId");
                    TreeNode parent = null;
                    if (parentId != null && byId.ContainsKey(parentId)) parent = byId[parentId];
                    if (parent != null) parent.Nodes.Add(pair.Value);
                    else tree.Nodes.Add(pair.Value);
                    if (anchorId != null) pair.Value.ToolTipText = "绑定到标记：" + anchorId;
                }
                tree.ExpandAll();
                if (selectedId != null)
                {
                    var target = byId.ContainsKey(selectedId) ? byId[selectedId] : null;
                    if (target != null) tree.SelectedNode = target;
                }
            }
            finally
            {
                tree.EndUpdate();
                building = false;
            }
        }

        private static string Label(Dictionary<string, object> node)
        {
            string type = EngineModel.AsString(node, "type");
            string badge = type == "group" ? "分组" : type == "prop" ? "道具" : type == "spawn" ? "敌人" : type == "marker" ? "标记" : type == "anchor" ? "锚点" : "界面";
            string prefix = "";
            if (EngineModel.IsBool(node, "locked") && (bool)node["locked"]) prefix += "[锁] ";
            if (EngineModel.IsBool(node, "enabled") && !(bool)node["enabled"]) prefix += "[隐] ";
            return prefix + EngineModel.AsString(node, "name") + "  (" + badge + ")";
        }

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
    }
}
