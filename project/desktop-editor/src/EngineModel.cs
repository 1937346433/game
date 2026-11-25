using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace AbyssCode
{
    public class EngineValidationException : Exception
    {
        public EngineValidationException(string message) : base(message) { }
    }

    public sealed class ComponentSpec
    {
        public string Label;
        public List<string> Types = new List<string>();
        public Dictionary<string, object> Defaults = new Dictionary<string, object>();
    }

    public static class EngineModel
    {
        public static readonly string[] Types = { "group", "prop", "spawn", "marker", "anchor", "ui" };
        public static readonly string[] Kinds = { "crate", "chest", "barrel", "desk", "shelf", "lamp", "pillar", "rubble", "blood", "door", "stele", "altar", "sigil", "urn", "planter", "sack", "books", "rug", "banner", "tree", "bush", "well", "bench", "house" };
        public static readonly string[] ChestStyles = { "oak", "velvet", "verdigris", "moonstone", "cinder" };
        public static readonly string[] ChestStyleLabels = { "A · 旧橡木补给箱", "B · 绯绒贵族宝匣", "C · 苔铜炼金匣", "D · 月纹石质遗匣", "E · 灰烬封印铁箱" };
        public static readonly string[] Enemies = { "slime", "crawler", "shooter" };

        private static readonly Dictionary<string, ComponentSpec> Components = new Dictionary<string, ComponentSpec>(StringComparer.Ordinal)
        {
            { "Appearance", new ComponentSpec { Label = "外观", Types = { "prop" }, Defaults = { { "kind", "crate" }, { "color", "#897154" }, { "height", (double)24 } } } },
            { "Collision", new ComponentSpec { Label = "碰撞体", Types = { "prop" }, Defaults = { { "solid", true }, { "pad", 1.5 }, { "condition", "" } } } },
            { "PointLight", new ComponentSpec { Label = "自发光", Types = { "prop" }, Defaults = { { "enabled", true } } } },
            { "Spawn", new ComponentSpec { Label = "敌人生成", Types = { "spawn" }, Defaults = { { "kind", "slime" }, { "condition", "" } } } },
            { "UIStyle", new ComponentSpec { Label = "界面样式", Types = { "ui" }, Defaults = { { "background", "#182438" }, { "color", "#e2e8f0" }, { "fontSize", (double)14 }, { "opacity", (double)1 }, { "borderRadius", (double)8 } } } },
            { "Text", new ComponentSpec { Label = "文本", Types = { "ui" }, Defaults = { { "text", "新的文本" } } } },
            { "Action", new ComponentSpec { Label = "点击提示", Types = { "ui" }, Defaults = { { "message", "已触发按钮" } } } }
        };

        private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        private static readonly HashSet<string> ProtoKeys = new HashSet<string>(StringComparer.Ordinal) { "__proto__", "prototype", "constructor" };

        public static Dictionary<string, ComponentSpec> ComponentsByName { get { return Components; } }

        public static object Clone(object value)
        {
            return Normalize(Serializer.Deserialize<object>(Serializer.Serialize(value)));
        }

        /// <summary>
        /// JavaScriptSerializer 会把 JSON 数组反序列化成 object[]，
        /// 工程模型统一使用 List&lt;object&gt;，因此在这里递归归一化。
        /// </summary>
        public static object Normalize(object value)
        {
            var array = value as object[];
            if (array != null)
            {
                var list = new List<object>();
                foreach (var item in array) list.Add(Normalize(item));
                return list;
            }
            var dictionary = value as Dictionary<string, object>;
            if (dictionary != null)
            {
                var result = new Dictionary<string, object>(StringComparer.Ordinal);
                foreach (var pair in dictionary) result[pair.Key] = Normalize(pair.Value);
                return result;
            }
            return value;
        }

        public static string Uid()
        {
            return "node-" + DateTime.UtcNow.Ticks.ToString("x", CultureInfo.InvariantCulture) + "-" + Guid.NewGuid().ToString("N").Substring(0, 8).ToLowerInvariant();
        }

        public static Dictionary<string, object> Obj()
        {
            return new Dictionary<string, object>(StringComparer.Ordinal);
        }

        public static List<object> Arr()
        {
            return new List<object>();
        }

        public static Dictionary<string, object> Node(string type, string name, double x, double y)
        {
            var n = Obj();
            n["id"] = Uid();
            n["type"] = type;
            n["name"] = name;
            n["parentId"] = null;
            n["anchorId"] = null;
            n["enabled"] = true;
            n["locked"] = false;
            n["x"] = x;
            n["y"] = y;
            n["width"] = type == "ui" ? (double)180 : (double)32;
            n["height"] = type == "ui" ? (double)48 : (double)32;
            n["rotation"] = 0;
            n["layer"] = 0;
            n["data"] = Obj();
            n["source"] = Obj();
            n["components"] = Obj();
            return n;
        }

        public static Dictionary<string, object> ById(Dictionary<string, object> scene, string id)
        {
            if (scene == null || id == null) return null;
            foreach (var node in Nodes(scene))
            {
                if (Equals(AsString(node, "id"), id)) return node;
            }
            return null;
        }

        public static List<Dictionary<string, object>> Nodes(Dictionary<string, object> scene)
        {
            var result = new List<Dictionary<string, object>>();
            if (scene == null) return result;
            var list = AsArray(scene["nodes"]);
            foreach (var item in list)
            {
                var node = item as Dictionary<string, object>;
                if (node != null) result.Add(node);
            }
            return result;
        }

        public static Dictionary<string, double> Point(Dictionary<string, object> scene, Dictionary<string, object> node, HashSet<string> seen)
        {
            if (node == null) throw new EngineValidationException("对象为空");
            if (seen == null) seen = new HashSet<string>(StringComparer.Ordinal);
            if (!seen.Add(AsString(node, "id"))) throw new EngineValidationException("对象层级或锚点存在循环");
            string parentId = AsString(node, "anchorId");
            if (parentId == null) parentId = AsString(node, "parentId");
            Dictionary<string, object> parent = parentId == null ? null : ById(scene, parentId);
            var p = parent == null ? new Dictionary<string, double> { { "x", 0 }, { "y", 0 } } : Point(scene, parent, seen);
            return new Dictionary<string, double> { { "x", Num(node, "x") + p["x"] }, { "y", Num(node, "y") + p["y"] } };
        }

        public static bool Active(Dictionary<string, object> scene, Dictionary<string, object> node)
        {
            if (node == null || !IsBool(node, "enabled")) return false;
            string parentId = AsString(node, "parentId");
            if (parentId == null) return true;
            return Active(scene, ById(scene, parentId));
        }

        public static void SafeTree(object value, int depth)
        {
            if (depth >= 40) throw new EngineValidationException("工程嵌套过深");
            if (value is double || value is int || value is long || value is float)
            {
                if (!IsFinite(value)) throw new EngineValidationException("工程包含无效数值");
                return;
            }
            var list = value as List<object>;
            if (list != null)
            {
                foreach (var item in list) SafeTree(item, depth + 1);
                return;
            }
            if (!(value is Dictionary<string, object>)) return;
            foreach (var pair in (Dictionary<string, object>)value)
            {
                if (ProtoKeys.Contains(pair.Key)) throw new EngineValidationException("不安全的工程字段：" + pair.Key);
                SafeTree(pair.Value, depth + 1);
            }
        }

        private static void Number(object v, double min, double max, string name)
        {
            if (!IsNum(v) || !IsFinite(v) || Num(v) < min || Num(v) > max) throw new EngineValidationException(name + " 超出范围 " + min + "…" + max);
        }

        private static void Text(object v, int max, string name)
        {
            if (!(v is string) || ((string)v).Length > max) throw new EngineValidationException(name + " 格式无效");
        }

        public static void Validate(Dictionary<string, object> project)
        {
            if (project == null) throw new EngineValidationException("工程为空");
            SafeTree(project, 0);
            if (!IsInt(project, "schemaVersion", 1)) throw new EngineValidationException("仅支持 schemaVersion = 1 的工程");
            Text(project["name"], 120, "工程名");
            var scenes = AsArray(project["scenes"]);
            if (scenes == null || scenes.Count < 1 || scenes.Count > 32) throw new EngineValidationException("场景数量必须为 1…32");

            var sceneIds = new HashSet<string>(StringComparer.Ordinal);
            foreach (var item in scenes)
            {
                var s = item as Dictionary<string, object>;
                if (s == null) throw new EngineValidationException("场景结构无效");
                Text(s["id"], 100, "场景 ID");
                if (string.IsNullOrEmpty(AsString(s, "id")) || sceneIds.Contains(AsString(s, "id")) || ProtoKeys.Contains(AsString(s, "id")))
                    throw new EngineValidationException("场景 ID 重复、保留或为空");
                sceneIds.Add(AsString(s, "id"));
                Text(s["name"], 120, "场景名称");

                var baseObj = AsObject(s["base"]);
                var tiles = AsArray(baseObj == null ? null : baseObj["tiles"]);
                if (tiles == null || tiles.Count < 3 || tiles.Count > 128) throw new EngineValidationException("地图必须包含 3…128 行 tiles");
                var rows = new List<string>();
                for (int i = 0; i < tiles.Count; i++)
                {
                    var row = tiles[i] as string;
                    if (row == null) throw new EngineValidationException("地图各行必须为字符串");
                    rows.Add(row);
                }
                int width = rows[0].Length;
                if (width < 3 || width > 128) throw new EngineValidationException("地图各行必须等宽且不超过 128 格");
                for (int i = 0; i < rows.Count; i++)
                    if (rows[i].Length != width) throw new EngineValidationException("地图各行必须等宽且不超过 128 格");

                var nodes = Nodes(s);
                if (nodes.Count > 2000) throw new EngineValidationException("每个场景最多 2000 个对象");

                var nodeIds = new HashSet<string>(StringComparer.Ordinal);
                var markerKeys = new HashSet<string>(StringComparer.Ordinal);
                var roles = new HashSet<string>(StringComparer.Ordinal);
                var targets = new HashSet<string>(StringComparer.Ordinal);

                foreach (var node in nodes)
                {
                    Text(node["id"], 120, "对象 ID");
                    if (string.IsNullOrEmpty(AsString(node, "id")) || nodeIds.Contains(AsString(node, "id")) || ProtoKeys.Contains(AsString(node, "id")))
                        throw new EngineValidationException("对象 ID 重复、保留或为空");
                    nodeIds.Add(AsString(node, "id"));

                    string type = AsString(node, "type");
                    if (type == null || Array.IndexOf(Types, type) < 0) throw new EngineValidationException("未知对象类型");
                    Text(node["name"], 120, "对象名称");
                    if (!IsBool(node, "enabled") || !IsBool(node, "locked")) throw new EngineValidationException("对象状态无效");
                    Number(node["x"], -20000, 20000, "x");
                    Number(node["y"], -20000, 20000, "y");
                    Number(node["width"], 1, 4096, "width");
                    Number(node["height"], 1, 4096, "height");
                    Number(node["rotation"], -3600, 3600, "旋转");
                    Number(node["layer"], -1000, 1000, "层级");
                    if (!IsInt(node, "layer")) throw new EngineValidationException("层级必须为整数");

                    object parentId = node["parentId"], anchorId = node["anchorId"];
                    if (parentId != null && (!(parentId is string) || ((string)parentId).Length == 0)) throw new EngineValidationException("父级 ID 无效");
                    if (anchorId != null && (!(anchorId is string) || ((string)anchorId).Length == 0)) throw new EngineValidationException("绑定 ID 无效");

                    var data = AsObject(node["data"]);
                    var source = AsObject(node["source"]);
                    var comps = AsObject(node["components"]);
                    if (data == null || source == null || comps == null) throw new EngineValidationException("对象结构不完整");

                    if (type == "marker")
                    {
                        Text(data["key"], 100, "标记键");
                        if (string.IsNullOrEmpty(AsString(data, "key")) || markerKeys.Contains(AsString(data, "key")) || ProtoKeys.Contains(AsString(data, "key")))
                            throw new EngineValidationException("标记键重复、保留或为空");
                        markerKeys.Add(AsString(data, "key"));
                    }
                    if (type == "anchor")
                    {
                        string role = AsString(data, "role");
                        if (role != "spawn" && role != "exit" && role != "entry") throw new EngineValidationException("特殊锚点重复或无效");
                        if (!roles.Add(role)) throw new EngineValidationException("特殊锚点重复或无效");
                    }
                    if (type == "ui")
                    {
                        string kind = AsString(data, "kind");
                        if (kind != "builtin" && kind != "panel" && kind != "text" && kind != "button") throw new EngineValidationException("界面对象类型无效");
                        if (kind == "builtin")
                        {
                            string target = AsString(data, "target");
                            if (target != "hud-health" && target != "hud-location" && target != "hud-hint") throw new EngineValidationException("HUD 绑定重复或无效");
                            if (!targets.Add(target)) throw new EngineValidationException("HUD 绑定重复或无效");
                        }
                    }

                    foreach (var ck in comps.Keys)
                    {
                        ComponentSpec spec;
                        if (!Components.TryGetValue(ck, out spec)) throw new EngineValidationException("组件与对象类型不匹配：" + ck);
                        if (spec.Types.IndexOf(type) < 0) throw new EngineValidationException("组件与对象类型不匹配：" + ck);
                        var c = AsObject(comps[ck]);
                        if (c == null) throw new EngineValidationException("组件与对象类型不匹配：" + ck);
                        if (ck == "Appearance")
                        {
                            if (Array.IndexOf(Kinds, AsString(c, "kind")) < 0) throw new EngineValidationException("不支持的道具外观");
                            string color = AsString(c, "color");
                            if (!string.IsNullOrEmpty(color) && !Regex.IsMatch(color, "^#[\\da-f]{6}$", RegexOptions.IgnoreCase)) throw new EngineValidationException("颜色必须为六位十六进制");
                            if (c.ContainsKey("height")) Number(c["height"], 0, 512, "道具高度");
                            if (AsString(c, "kind") == "chest")
                            {
                                string chestStyle = AsString(c, "chestStyle");
                                if (!string.IsNullOrEmpty(chestStyle) && Array.IndexOf(ChestStyles, chestStyle) < 0) throw new EngineValidationException("不支持的箱子款式");
                                if (c.ContainsKey("emptyIf")) Text(c["emptyIf"], 2000, "取空条件");
                            }
                        }
                        else if (ck == "Collision")
                        {
                            if (!IsBool(c, "solid")) throw new EngineValidationException("碰撞开关无效");
                            Number(c["pad"], 0, 16, "碰撞收缩");
                        }
                        else if (ck == "PointLight")
                        {
                            if (!IsBool(c, "enabled")) throw new EngineValidationException("发光开关无效");
                        }
                        else if (ck == "Spawn")
                        {
                            if (Array.IndexOf(Enemies, AsString(c, "kind")) < 0) throw new EngineValidationException("不支持的敌人类型");
                        }
                        else if (ck == "Text")
                        {
                            if (AsString(data, "kind") == "builtin") throw new EngineValidationException("原生 HUD 文本由游戏数据绑定，请使用自定义文本对象");
                            Text(c["text"], 2000, "文本");
                        }
                        else if (ck == "Action")
                        {
                            if (AsString(data, "kind") != "button") throw new EngineValidationException("点击提示只适用于按钮");
                            Text(c["message"], 200, "提示信息");
                        }
                        else if (ck == "UIStyle")
                        {
                            if (!Regex.IsMatch(AsString(c, "background"), "^#[\\da-f]{6}$", RegexOptions.IgnoreCase) || !Regex.IsMatch(AsString(c, "color"), "^#[\\da-f]{6}$", RegexOptions.IgnoreCase)) throw new EngineValidationException("界面颜色无效");
                            Number(c["fontSize"], 8, 96, "字号");
                            Number(c["opacity"], 0, 1, "透明度");
                            Number(c["borderRadius"], 0, 200, "圆角");
                        }
                    }
                }

                foreach (var node in nodes)
                {
                    string pid = AsString(node, "parentId");
                    if (pid != null)
                    {
                        var parent = ById(s, pid);
                        if (parent == null || AsString(parent, "type") != "group") throw new EngineValidationException("父对象必须为分组");
                    }
                    string aid = AsString(node, "anchorId");
                    if (aid != null)
                    {
                        var anchor = ById(s, aid);
                        if (anchor == null || AsString(anchor, "type") != "marker" || AsString(node, "type") == "marker" || pid != null) throw new EngineValidationException("锚点绑定无效");
                    }
                    Point(s, node, null);
                }

                if (roles.Count != 3) throw new EngineValidationException("必须保留出生、出口和入场位置");
            }

            if (project.ContainsKey("menu"))
            {
                var menu = AsObject(project["menu"]);
                var menuNodes = AsArray(menu == null ? null : (menu.ContainsKey("nodes") ? menu["nodes"] : null));
                if (menu == null || menuNodes == null || menuNodes.Count > 3) throw new EngineValidationException("主菜单结构无效");
                var menuIds = new HashSet<string>(StringComparer.Ordinal);
                var menuTargets = new HashSet<string>(StringComparer.Ordinal);
                foreach (var item in menuNodes)
                {
                    var node = AsObject(item);
                    if (node == null) throw new EngineValidationException("主菜单对象结构无效");
                    Text(node.ContainsKey("id") ? node["id"] : null, 120, "菜单对象 ID");
                    string id = AsString(node, "id");
                    if (string.IsNullOrEmpty(id) || ProtoKeys.Contains(id) || !menuIds.Add(id)) throw new EngineValidationException("菜单对象 ID 重复、保留或为空");
                    if (AsString(node, "type") != "ui") throw new EngineValidationException("主菜单只允许界面对象");
                    Text(node.ContainsKey("name") ? node["name"] : null, 120, "菜单对象名称");
                    if (!IsBool(node, "enabled") || !IsBool(node, "locked")) throw new EngineValidationException("菜单对象状态无效");
                    Number(node.ContainsKey("x") ? node["x"] : null, -20000, 20000, "x");
                    Number(node.ContainsKey("y") ? node["y"] : null, -20000, 20000, "y");
                    Number(node.ContainsKey("width") ? node["width"] : null, 1, 4096, "width");
                    Number(node.ContainsKey("height") ? node["height"] : null, 1, 4096, "height");
                    Number(node.ContainsKey("rotation") ? node["rotation"] : null, -3600, 3600, "旋转");
                    Number(node.ContainsKey("layer") ? node["layer"] : null, -1000, 1000, "层级");
                    if (!IsInt(node, "layer")) throw new EngineValidationException("层级必须为整数");
                    if (!node.ContainsKey("parentId") || node["parentId"] != null || !node.ContainsKey("anchorId") || node["anchorId"] != null) throw new EngineValidationException("主菜单对象不能有父级或锚点");
                    var data = AsObject(node.ContainsKey("data") ? node["data"] : null);
                    string target = AsString(data, "target");
                    if (AsString(data, "kind") != "builtin" || (target != "btn-story" && target != "btn-start" && target != "btn-settings") || !menuTargets.Add(target))
                        throw new EngineValidationException("主菜单按钮绑定无效或重复");
                    if (AsObject(node.ContainsKey("source") ? node["source"] : null) == null) throw new EngineValidationException("菜单对象结构不完整");
                    var components = AsObject(node.ContainsKey("components") ? node["components"] : null);
                    if (components == null) throw new EngineValidationException("菜单对象结构不完整");
                    var textComponent = AsObject(components.ContainsKey("Text") ? components["Text"] : null);
                    if (textComponent == null) throw new EngineValidationException("菜单按钮必须有文本组件");
                    Text(textComponent.ContainsKey("text") ? textComponent["text"] : null, 2000, "文本");
                    foreach (var componentName in components.Keys)
                    {
                        var component = AsObject(components[componentName]);
                        if ((componentName != "Text" && componentName != "UIStyle") || component == null) throw new EngineValidationException("菜单组件无效：" + componentName);
                        if (componentName == "UIStyle")
                        {
                            string background = AsString(component, "background"), color = AsString(component, "color");
                            if (background == null || color == null || !Regex.IsMatch(background, "^#[\\da-f]{6}$", RegexOptions.IgnoreCase) || !Regex.IsMatch(color, "^#[\\da-f]{6}$", RegexOptions.IgnoreCase)) throw new EngineValidationException("界面颜色无效");
                            Number(component.ContainsKey("fontSize") ? component["fontSize"] : null, 8, 96, "字号");
                            Number(component.ContainsKey("opacity") ? component["opacity"] : null, 0, 1, "透明度");
                            Number(component.ContainsKey("borderRadius") ? component["borderRadius"] : null, 0, 200, "圆角");
                        }
                    }
                }
            }

            if (sceneIds.Contains(AsString(project, "entry"))) return;
            throw new EngineValidationException("入口场景不存在");
        }

        public static Dictionary<string, object> CompileScene(Dictionary<string, object> scene)
        {
            var map = (Dictionary<string, object>)Clone(AsObject(scene["base"]));
            map["name"] = AsString(scene, "name");
            map["markers"] = Obj();
            map["props"] = Arr();
            map["spawns"] = Arr();

            var ordered = new List<Dictionary<string, object>>(Nodes(scene));
            ordered.Sort(delegate(Dictionary<string, object> a, Dictionary<string, object> b) { return Num(a, "layer").CompareTo(Num(b, "layer")); });

            foreach (var node in ordered)
            {
                var point = Point(scene, node, null);
                var p = Obj();
                p["x"] = point["x"];
                p["y"] = point["y"];
                string type = AsString(node, "type");
                if (type == "marker") AsObject(map["markers"])[AsString(AsObject(node["data"]), "key")] = p;
                if (type == "anchor") map[AsString(AsObject(node["data"]), "role")] = p;
                if (!Active(scene, node)) continue;
                var c = AsObject(node["components"]);
                if (type == "prop")
                {
                    var raw = (Dictionary<string, object>)Clone(AsObject(node["source"]));
                    raw["at"] = p;
                    raw.Remove("dx");
                    raw.Remove("dy");
                    var appearance = c.ContainsKey("Appearance") ? AsObject(c["Appearance"]) : null;
                    if (appearance == null) appearance = Obj();
                    raw["kind"] = AsString(appearance, "kind") ?? "crate";
                    raw["color"] = AsString(appearance, "color") ?? null;
                    raw["h"] = appearance.ContainsKey("height") ? appearance["height"] : null;
                    if (AsString(raw, "kind") == "chest")
                    {
                        string chestStyle = AsString(appearance, "chestStyle");
                        raw["chestStyle"] = string.IsNullOrEmpty(chestStyle) ? (AsString(raw, "chestStyle") ?? "oak") : chestStyle;
                        raw["emptyIf"] = appearance.ContainsKey("emptyIf") ? (AsString(appearance, "emptyIf") ?? "") : AsString(raw, "emptyIf");
                        raw["color"] = null;
                    }
                    else { raw.Remove("chestStyle"); raw.Remove("emptyIf"); raw.Remove("chestEmpty"); raw.Remove("open"); }
                    raw["tw"] = Num(node, "width") / 32.0;
                    raw["th"] = Num(node, "height") / 32.0;
                    raw["rot"] = Num(node, "rotation") * Math.PI / 180.0;
                    var collision = c.ContainsKey("Collision") ? AsObject(c["Collision"]) : null;
                    raw["solid"] = collision != null && IsBool(collision, "solid") && (bool)collision["solid"];
                    raw["pad"] = collision == null ? 1.5 : collision["pad"];
                    raw["solidIf"] = collision == null ? null : (AsString(collision, "condition") ?? null);
                    var light = c.ContainsKey("PointLight") ? AsObject(c["PointLight"]) : null;
                    raw["lit"] = light != null && IsBool(light, "enabled") && (bool)light["enabled"];
                    raw["label"] = AsString(node, "name");
                    ((List<object>)map["props"]).Add(raw);
                }
                if (type == "spawn")
                {
                    var raw = (Dictionary<string, object>)Clone(AsObject(node["source"]));
                    raw["at"] = p;
                    var spawn = c.ContainsKey("Spawn") ? AsObject(c["Spawn"]) : null;
                    raw["kind"] = spawn == null ? "slime" : AsString(spawn, "kind");
                    raw["cond"] = spawn == null ? null : (AsString(spawn, "condition") ?? null);
                    ((List<object>)map["spawns"]).Add(raw);
                }
            }
            return map;
        }

        public static Dictionary<string, object> CreateNode(string type, double x, double y, string kind)
        {
            var n = Node(type, DefaultName(type), x, y);
            if (type == "prop")
            {
                var appearance = (Dictionary<string, object>)Clone(Components["Appearance"].Defaults);
                appearance["color"] = "";
                ((Dictionary<string, object>)n["components"])["Appearance"] = appearance;
                ((Dictionary<string, object>)n["components"])["Collision"] = (Dictionary<string, object>)Clone(Components["Collision"].Defaults);
                if (kind != null) appearance["kind"] = kind;
                if (kind == "chest")
                {
                    n["name"] = "道具箱";
                    appearance.Remove("height");
                    appearance["chestStyle"] = "oak";
                    appearance["emptyIf"] = "";
                }
                if (kind == "house")
                {
                    appearance.Remove("height"); n["name"] = KindLabel(kind);
                    n["width"] = 128.0; n["height"] = 96.0;
                    var collision = (Dictionary<string, object>)((Dictionary<string, object>)n["components"])["Collision"];
                    collision["pad"] = 0.0;
                }
                if (Array.IndexOf(new[] { "urn", "planter", "sack", "books", "rug", "banner" }, kind) >= 0)
                {
                    appearance.Remove("height");
                    var collision = (Dictionary<string, object>)((Dictionary<string, object>)n["components"])["Collision"];
                    collision["solid"] = kind != "books" && kind != "rug" && kind != "banner";
                    collision["pad"] = kind == "sack" ? 4.5 : 6.0;
                }
                if (Array.IndexOf(new[] { "tree", "bush", "well", "bench" }, kind) >= 0)
                {
                    appearance.Remove("height");
                    n["name"] = KindLabel(kind);
                    n["width"] = kind == "tree" ? 64.0 : kind == "bench" ? 57.6 : kind == "well" ? 48.0 : 38.4;
                    n["height"] = kind == "bench" ? 25.6 : (double)n["width"];
                    var collision = (Dictionary<string, object>)((Dictionary<string, object>)n["components"])["Collision"];
                    collision["pad"] = kind == "tree" ? 16.0 : kind == "bench" ? 3.0 : 4.0;
                }
            }
            if (type == "spawn") ((Dictionary<string, object>)n["components"])["Spawn"] = (Dictionary<string, object>)Clone(Components["Spawn"].Defaults);
            if (type == "marker") ((Dictionary<string, object>)n["data"])["key"] = "标记-" + AsString(n, "id").Substring(AsString(n, "id").Length - 8);
            if (type == "ui")
            {
                ((Dictionary<string, object>)n["data"])["kind"] = kind ?? "text";
                n["width"] = 180;
                n["height"] = 48;
                ((Dictionary<string, object>)n["components"])["UIStyle"] = (Dictionary<string, object>)Clone(Components["UIStyle"].Defaults);
                if (kind != "panel") ((Dictionary<string, object>)n["components"])["Text"] = (Dictionary<string, object>)Clone(Components["Text"].Defaults);
                if (kind == "button") ((Dictionary<string, object>)n["components"])["Action"] = (Dictionary<string, object>)Clone(Components["Action"].Defaults);
            }
            return n;
        }

        public static string KindLabel(string kind)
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

        public static string EnemyLabel(string kind)
        {
            switch (kind)
            {
                case "slime": return "史莱姆";
                case "crawler": return "爬行者";
                case "shooter": return "射手";
                default: return kind;
            }
        }

        public static string DefaultName(string type)
        {
            switch (type)
            {
                case "prop": return "新道具";
                case "spawn": return "敌人出生点";
                case "marker": return "标记点";
                case "ui": return "界面对象";
                case "group": return "新分组";
                default: return type;
            }
        }

        public static Dictionary<string, object> Parse(string json)
        {
            if (json.Length > 4 * 1024 * 1024) throw new EngineValidationException("工程文件不能超过 4 MB");
            var parsed = Normalize(Serializer.Deserialize<object>(json)) as Dictionary<string, object>;
            if (parsed == null) throw new EngineValidationException("工程格式无效");
            Validate(parsed);
            return parsed;
        }

        /// <summary>打开工程文件；若文件是 abyss-runtime 运行包，则取出其中的 project。</summary>
        public static Dictionary<string, object> ParseProject(string json)
        {
            if (json.Length > 4 * 1024 * 1024) throw new EngineValidationException("工程文件不能超过 4 MB");
            var parsed = Normalize(Serializer.Deserialize<object>(json)) as Dictionary<string, object>;
            if (parsed == null) throw new EngineValidationException("工程格式无效");
            if (AsString(parsed, "format") == "abyss-runtime" && parsed.ContainsKey("project"))
                parsed = AsObject(parsed["project"]);
            Validate(parsed);
            return parsed;
        }

        public static Dictionary<string, object> Bundle(Dictionary<string, object> project)
        {
            Validate(project);
            var bundle = Obj();
            bundle["format"] = "abyss-runtime";
            bundle["version"] = 1;
            bundle["project"] = Clone(project);
            return bundle;
        }

        public static string Serialize(object value)
        {
            return Serializer.Serialize(value);
        }

        #region Type helpers
        public static bool IsNum(object v)
        {
            return v is int || v is long || v is double || v is float || v is decimal;
        }

        public static double Num(object v)
        {
            if (v is int) return (int)v;
            if (v is long) return (long)v;
            if (v is double) return (double)v;
            if (v is float) return (float)v;
            if (v is decimal) return (double)(decimal)v;
            return 0;
        }

        public static bool IsFinite(object v)
        {
            if (v is double) return !((double)v != (double)v) && Math.Abs((double)v) < double.MaxValue;
            if (v is float) return !((float)v != (float)v) && Math.Abs((float)v) < float.MaxValue;
            return true;
        }

        public static double Num(Dictionary<string, object> o, string key)
        {
            object v;
            if (o == null || !o.TryGetValue(key, out v)) return 0;
            return Num(v);
        }

        public static bool IsInt(Dictionary<string, object> o, string key, int expected)
        {
            object v;
            if (o == null || !o.TryGetValue(key, out v)) return false;
            return v is int && (int)v == expected;
        }

        public static bool IsInt(Dictionary<string, object> o, string key)
        {
            object v;
            if (o == null || !o.TryGetValue(key, out v)) return false;
            return v is int || (v is long && (long)v >= int.MinValue && (long)v <= int.MaxValue);
        }

        public static bool IsBool(Dictionary<string, object> o, string key)
        {
            object v;
            if (o == null || !o.TryGetValue(key, out v)) return false;
            return v is bool;
        }

        public static bool AsBool(Dictionary<string, object> o, string key)
        {
            object v;
            if (o == null || !o.TryGetValue(key, out v) || !(v is bool)) return false;
            return (bool)v;
        }

        public static string AsString(Dictionary<string, object> o, string key)
        {
            object v;
            if (o == null || !o.TryGetValue(key, out v) || v == null) return null;
            return v as string;
        }

        public static Dictionary<string, object> AsObject(object v)
        {
            return v as Dictionary<string, object>;
        }

        public static List<object> AsArray(object v)
        {
            return v as List<object>;
        }
        #endregion
    }
}
