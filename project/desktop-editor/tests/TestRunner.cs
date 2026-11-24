using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace AbyssCode.Tests
{
    internal static class TestRunner
    {
        private static string work;
        private static string frontend;
        private static int passed, failed;

        [STAThread]
        private static int Main(string[] args)
        {
            if (args.Length >= 2 && args[0] == "--serve")
            {
                string root = Path.GetFullPath(args[1]);
                var imported = GameMapImporter.Import(DocumentIO.Read(Path.Combine(root, "js", "map-data.js")).Text, "试玩验证");
                using (var server = new PlayServer(root, EngineModel.Serialize(EngineModel.Bundle(imported))))
                {
                    server.Start();
                    Console.WriteLine("URL=" + server.Url);
                    Console.Out.Flush();
                    Thread.Sleep(30000);
                }
                return 0;
            }
            Console.OutputEncoding = Encoding.UTF8;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            work = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "test-work-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(work);
            frontend = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "..", "frontend"));
            try
            {
                Run("js literal parser", JsLiteralTests);
                Run("import real game maps into engine project", ImportGameMaps);
                Run("project validation rejects invalid data", Validation);
                Run("compile scene back to game map definition", Compile);
                Run("transactional store undo redo and dirty", StoreHistory);
                Run("tile grid painting and row column editing", TileEditing);
                Run("save and reopen project round trip", SaveOpen);
                Run("play server bridge and static assets", PlayBridge);
                Run("engine window viewport hierarchy and inspector", EngineWindow);
                Console.WriteLine("RESULT: " + passed + " passed, " + failed + " failed");
                return failed == 0 ? 0 : 1;
            }
            finally
            {
                try { Directory.Delete(work, true); } catch { }
            }
        }

        private static void Run(string name, Action action)
        {
            try { action(); passed++; Console.WriteLine("PASS " + name); }
            catch (Exception error) { failed++; Console.WriteLine("FAIL " + name + ": " + error); }
        }

        private static void Check(bool value, string message) { if (!value) throw new Exception(message); }
        private static bool HasLabel(Control root, string text)
        {
            foreach (Control child in root.Controls)
            {
                var label = child as Label;
                if (label != null && label.Text == text) return true;
                if (HasLabel(child, text)) return true;
            }
            return false;
        }
        private static void Equal<T>(T expected, T actual, string message)
        {
            if (!Object.Equals(expected, actual)) throw new Exception(message + " (expected " + expected + ", actual " + actual + ")");
        }
        private static T Throws<T>(Action action) where T : Exception
        {
            try { action(); }
            catch (T error) { return error; }
            throw new Exception("Expected " + typeof(T).Name);
        }
        private static void Pump(int milliseconds)
        {
            Stopwatch watch = Stopwatch.StartNew();
            while (watch.ElapsedMilliseconds < milliseconds) { Application.DoEvents(); Thread.Sleep(10); }
        }

        private static void JsLiteralTests()
        {
            var value = JsLiteral.Parse("// 注释\n{ a: 1, 'b': 'x\\n', c: [true, false, null,], d: { e: 2.5 }, /* 块 */ }");
            var obj = EngineModel.AsObject(value);
            Equal(1.0, EngineModel.Num(obj, "a"), "integer key");
            Equal("x\n", EngineModel.AsString(obj, "b"), "escaped string");
            var c = EngineModel.AsArray(obj["c"]);
            Equal(3, c.Count, "trailing comma array");
            Equal(true, (bool)c[0], "true literal");
            Equal(2.5, EngineModel.Num(EngineModel.AsObject(obj["d"]), "e"), "float");
            var sizes = EngineModel.AsObject(JsLiteral.Parse("{tw:.85, th:.7, rot:-.3}"));
            Equal(.85, EngineModel.Num(sizes, "tw"), "leading decimal map width");
            Equal(-.3, EngineModel.Num(sizes, "rot"), "negative decimal rotation");
            Throws<JsParseException>(delegate { JsLiteral.Parse("{ a: 1, b: }"); });
        }

        private static void ImportGameMaps()
        {
            string mapData = Path.Combine(frontend, "js", "map-data.js");
            Check(File.Exists(mapData), "map-data.js not found at " + mapData);
            var project = GameMapImporter.Import(DocumentIO.Read(mapData).Text, "导入测试");
            Equal(1, EngineModel.Num(project, "schemaVersion"), "schema version");
            Equal("ch1.hall", EngineModel.AsString(project, "entry"), "entry scene");
            var scenes = EngineModel.AsArray(project["scenes"]);
            foreach (string id in new[] { "ch1.hall", "ch1.cellar", "ch1.courtyard", "ch1.forest" })
                Check(scenes.Exists(delegate(object entry) { return EngineModel.AsString(EngineModel.AsObject(entry), "id") == id; }), id + " imported");
            var hall = EngineModel.AsObject(scenes[0]);
            Equal("ch1.hall", EngineModel.AsString(hall, "id"), "first scene id");
            Equal("一层 · 门厅", EngineModel.AsString(hall, "name"), "scene name from map data");
            var tiles = EngineModel.AsArray(EngineModel.AsObject(hall["base"])["tiles"]);
            Equal(20, tiles.Count, "hall rows");
            Equal(32, ((string)tiles[0]).Length, "hall columns");

            var nodes = EngineModel.Nodes(hall);
            Check(nodes.Count > 20, "nodes imported: " + nodes.Count);
            int markers = 0, anchors = 0, props = 0, spawns = 0;
            foreach (var node in nodes)
            {
                string type = EngineModel.AsString(node, "type");
                if (type == "marker") markers++;
                else if (type == "anchor") anchors++;
                else if (type == "prop") props++;
                else if (type == "spawn") spawns++;
            }
            Check(markers >= 9, "hall markers and scene connections imported");
            Equal(3, anchors, "three anchors");
            Check(props >= 42, "hall props including decorations and scene doors");
            Equal(3, spawns, "hall spawns");

            var desk = EngineModel.Nodes(hall).Find(delegate(Dictionary<string, object> n)
            {
                return EngineModel.AsString(n, "type") == "prop" && EngineModel.AsString(n, "name") == "书桌";
            });
            Check(desk != null, "named prop imported as desk");
            Check(EngineModel.AsString(desk, "anchorId") != null, "desk bound to marker");

            var scene = EngineModel.AsObject(scenes[1]);
            Equal("ch1.cellar", EngineModel.AsString(scene, "id"), "second scene id");
            Check(EngineModel.AsArray(EngineModel.AsObject(scene["base"])["tiles"]).Count == 20, "cellar rows");
            var forest = EngineModel.AsObject(scenes.Find(delegate(object entry) { return EngineModel.AsString(EngineModel.AsObject(entry), "id") == "ch1.forest"; }));
            var forestMap = EngineModel.CompileScene(forest);
            var forestTiles = EngineModel.AsArray(forestMap["tiles"]);
            Equal(56, forestTiles.Count, "forest preserves all northward rows");
            Equal(32, ((string)forestTiles[0]).Length, "forest columns");
            Equal(true, (bool)forestMap["outdoors"], "forest outdoors retained");
            Equal("after-rain", EngineModel.AsString(forestMap, "weather"), "forest weather retained");
            var undergrowth = EngineModel.AsObject(EngineModel.AsObject(forestMap["legend"])["f"]);
            Equal(true, (bool)undergrowth["solid"], "dense forest blocks movement");
            Equal(false, (bool)undergrowth["wall"], "forest perimeter is not a stone wall");
            Equal("grass", EngineModel.AsString(undergrowth, "surface"), "forest surface retained");
        }

        private static void Validation()
        {
            var project = EngineForm.CreateEmptyProject();
            EngineModel.Validate(project);

            var menuNode = EngineModel.Node("ui", "进入剧情", 20, 30);
            EngineModel.AsObject(menuNode["data"])["kind"] = "builtin";
            EngineModel.AsObject(menuNode["data"])["target"] = "btn-story";
            EngineModel.AsObject(menuNode["components"])["Text"] = new Dictionary<string, object> { { "text", "进入剧情" } };
            project["menu"] = new Dictionary<string, object> { { "nodes", new List<object> { menuNode } } };
            EngineModel.Validate(project);
            var menuRoundTrip = EngineModel.Parse(EngineModel.Serialize(project));
            Equal(1, EngineModel.AsArray(EngineModel.AsObject(menuRoundTrip["menu"])["nodes"]).Count, "optional menu round-trips");
            var invalidMenu = (Dictionary<string, object>)EngineModel.Clone(project);
            var invalidMenuNode = EngineModel.AsObject(EngineModel.AsArray(EngineModel.AsObject(invalidMenu["menu"])["nodes"])[0]);
            EngineModel.AsObject(invalidMenuNode["data"])["target"] = "unsupported";
            Throws<EngineValidationException>(delegate { EngineModel.Validate(invalidMenu); });
            var unsafeMenu = (Dictionary<string, object>)EngineModel.Clone(project);
            var unsafeMenuNode = EngineModel.AsObject(EngineModel.AsArray(EngineModel.AsObject(unsafeMenu["menu"])["nodes"])[0]);
            unsafeMenuNode["__proto__"] = new Dictionary<string, object>();
            Throws<EngineValidationException>(delegate { EngineModel.Validate(unsafeMenu); });
            project.Remove("menu");

            var copy = (Dictionary<string, object>)EngineModel.Clone(project);
            copy["schemaVersion"] = 2;
            Throws<EngineValidationException>(delegate { EngineModel.Validate(copy); });

            copy = (Dictionary<string, object>)EngineModel.Clone(project);
            var scene = EngineModel.AsObject(EngineModel.AsArray(copy["scenes"])[0]);
            var tiles = EngineModel.AsArray(EngineModel.AsObject(scene["base"])["tiles"]);
            tiles[1] = "###";
            Throws<EngineValidationException>(delegate { EngineModel.Validate(copy); });

            copy = (Dictionary<string, object>)EngineModel.Clone(project);
            scene = EngineModel.AsObject(EngineModel.AsArray(copy["scenes"])[0]);
            var nodes = EngineModel.AsArray(scene["nodes"]);
            var duplicate = (Dictionary<string, object>)EngineModel.Clone(EngineModel.AsObject(nodes[0]));
            nodes.Add(duplicate);
            Throws<EngineValidationException>(delegate { EngineModel.Validate(copy); });

            copy = (Dictionary<string, object>)EngineModel.Clone(project);
            scene = EngineModel.AsObject(EngineModel.AsArray(copy["scenes"])[0]);
            EngineModel.AsArray(scene["nodes"]).RemoveAt(0);
            Throws<EngineValidationException>(delegate { EngineModel.Validate(copy); });
        }

        private static void Compile()
        {
            string mapData = Path.Combine(frontend, "js", "map-data.js");
            var project = GameMapImporter.Import(DocumentIO.Read(mapData).Text, "编译测试");
            var scene = EngineModel.AsObject(EngineModel.AsArray(project["scenes"])[0]);
            var map = EngineModel.CompileScene(scene);
            Equal("一层 · 门厅", EngineModel.AsString(map, "name"), "compiled name");
            var markers = EngineModel.AsObject(map["markers"]);
            Check(markers.ContainsKey("出生点"), "marker compiled");
            Equal(4 * 32 + 16.0, EngineModel.Num(EngineModel.AsObject(markers["出生点"]), "x"), "marker pixel x");
            var props = EngineModel.AsArray(map["props"]);
            Equal(EngineModel.Nodes(scene).FindAll(delegate(Dictionary<string, object> n) { return EngineModel.AsString(n, "type") == "prop"; }).Count,
                props.Count, "all imported props compile back");
            var spawn = EngineModel.AsObject(map["spawn"]);
            Equal(4 * 32 + 16.0, EngineModel.Num(spawn, "x"), "spawn anchor compiled");

            bool foundDoor = false;
            foreach (var item in props)
            {
                var prop = EngineModel.AsObject(item);
                if (EngineModel.AsString(prop, "label") == "通往地窖")
                {
                    foundDoor = true;
                    Equal(true, (bool)prop["doorway"], "scene doorway preserved");
                    Equal(true, (bool)prop["solid"], "scene door collision preserved");
                }
            }
            Check(foundDoor, "door prop compiled");
        }

        private static void StoreHistory()
        {
            var store = new EngineStore(EngineForm.CreateEmptyProject());
            Check(!store.Dirty, "fresh store clean");
            int revision = store.Revision;
            bool changed = store.Commit(delegate(Dictionary<string, object> p)
            {
                var scene = EngineModel.AsObject(EngineModel.AsArray(p["scenes"])[0]);
                EngineModel.AsObject(scene["base"])["light"] = 0.5;
            });
            Check(changed, "commit applied");
            Equal(revision + 1, store.Revision, "revision increments");
            Check(store.Dirty, "dirty after commit");
            Check(store.Undo(), "undo available");
            Equal(1.0, EngineModel.Num(EngineModel.AsObject(EngineModel.AsObject(EngineModel.AsArray(store.Project["scenes"])[0])["base"]), "light"), "undo restores light");
            Check(!store.Dirty, "undo to saved baseline is clean");
            Check(store.Redo(), "redo available");
            Equal(0.5, EngineModel.Num(EngineModel.AsObject(EngineModel.AsObject(EngineModel.AsArray(store.Project["scenes"])[0])["base"]), "light"), "redo reapplies");

            int beforeFailure = store.Revision;
            Throws<EngineValidationException>(delegate
            {
                store.Commit(delegate(Dictionary<string, object> p) { p["entry"] = "missing"; });
            });
            Equal(beforeFailure, store.Revision, "failed commit does not advance revision");

            store.MarkSaved();
            Check(!store.Dirty, "mark saved clears dirty");
        }

        private static void TileEditing()
        {
            var grid = new TileGrid(new List<object> { "#####", "#...#", "#####" });
            Equal(5, grid.Width, "width");
            Equal(3, grid.Height, "height");
            Equal('#', grid.At(0, 0), "corner is wall");
            Equal('.', grid.At(1, 1), "center is floor");

            var rows = grid.Set(1, 1, 'A');
            Equal('A', rows[1][1], "set tile");
            Equal(5, rows[1].Length, "row width preserved");

            rows = grid.PaintRect(1, 1, 3, 1, 'B');
            Equal("BBB", rows[1].Substring(1, 3), "rect paint");

            var filled = new TileGrid(new List<object> { "#####", "#...#", "#...#", "#####" });
            rows = filled.Fill(1, 1, 'C');
            Equal("CCC", rows[1].Substring(1, 3), "flood fill row 1");
            Equal('#', rows[0][0], "fill stops at wall");

            rows = filled.InsertRow(2);
            Equal(5, rows.Count, "row inserted");
            Equal(5, rows[2].Length, "inserted row width");
            rows = filled.InsertColumn(2);
            Equal(6, rows[1].Length, "column inserted");
            var widened = new TileGrid(rows);
            rows = widened.RemoveColumn(2);
            Equal(5, rows[1].Length, "column removed");
            rows = filled.RemoveRow(1);
            Equal(3, rows.Count, "row removed");
            var minimal = new TileGrid(new List<object> { "###", "###", "###" });
            Throws<EngineValidationException>(delegate { minimal.RemoveRow(0); });
        }

        private static void PlayBridge()
        {
            var project = EngineForm.CreateEmptyProject();
            string bundle = EngineModel.Serialize(EngineModel.Bundle(project));
            using (var server = new PlayServer(frontend, bundle))
            {
                server.Start();
                Check(server.Port > 0, "port assigned");
                string bridge = HttpGet(server.Url);
                Check(bridge.Contains("AbyssEditorModel") && bridge.Contains("PUBLISHED_KEY"), "bridge uses game's own storage key");
                Check(bridge.Contains("index.html?edited=1"), "bridge navigates to published game");
                using (var evil = new PlayServer(frontend, "{\"x\":\"</script><script>alert(1)</script>\"}"))
                {
                    evil.Start();
                    string escaped = HttpGet(evil.Url);
                    Check(escaped.Contains("<\\/script>"), "payload closing tag escaped");
                }
                string script = HttpGet("http://127.0.0.1:" + server.Port + "/js/editor-model.js");
                Check(script.Contains("AbyssEditorModel"), "static js served");
                string missing = HttpGet("http://127.0.0.1:" + server.Port + "/nope.js");
                Equal("<404>", missing, "missing file returns 404");
                server.Stop();
            }
        }

        private static void SaveOpen()
        {
            string mapData = Path.Combine(frontend, "js", "map-data.js");
            var project = GameMapImporter.Import(DocumentIO.Read(mapData).Text, "往返测试");
            var before = EngineModel.Serialize(EngineModel.CompileScene(EngineModel.AsObject(EngineModel.AsArray(project["scenes"])[0])));

            string path = Path.Combine(work, "roundtrip.json");
            string stamp = DocumentIO.WriteAtomic(path, EngineModel.Serialize(project), TextEncodingKind.Utf8, "\n");
            Check(stamp != null && File.Exists(path), "project written");

            var reopened = EngineModel.Parse(DocumentIO.Read(path).Text);
            Equal(EngineModel.AsArray(project["scenes"]).Count, EngineModel.AsArray(reopened["scenes"]).Count, "reopened scenes");
            Equal("ch1.hall", EngineModel.AsString(reopened, "entry"), "entry preserved");
            var after = EngineModel.Serialize(EngineModel.CompileScene(EngineModel.AsObject(EngineModel.AsArray(reopened["scenes"])[0])));
            Equal(before, after, "compiled output identical after round trip");

            var bundle = EngineModel.Bundle(reopened);
            Equal("abyss-runtime", EngineModel.AsString(bundle, "format"), "bundle format");
            Equal(1, EngineModel.Num(bundle, "version"), "bundle version");
            Check(EngineModel.Serialize(bundle).Length > 1000, "bundle payload present");

            var json = DocumentIO.Read(path);
            Equal(TextEncodingKind.Utf8, json.EncodingKind, "project encoding");
            Check(json.Text.Length < 4 * 1024 * 1024, "project under 4 MB");
        }

        private static string HttpGet(string url)
        {
            var uri = new Uri(url);
            using (var client = new TcpClient())
            {
                client.Connect(uri.Host, uri.Port);
                using (var stream = client.GetStream())
                {
                    string request = "GET " + uri.PathAndQuery + " HTTP/1.1\r\nHost: " + uri.Host + "\r\nConnection: close\r\n\r\n";
                    byte[] data = Encoding.ASCII.GetBytes(request);
                    stream.Write(data, 0, data.Length);
                    using (var reader = new StreamReader(stream, Encoding.UTF8))
                    {
                        string all = reader.ReadToEnd();
                        int headerEnd = all.IndexOf("\r\n\r\n", StringComparison.Ordinal);
                        if (all.StartsWith("HTTP/1.1 404", StringComparison.Ordinal)) return "<404>";
                        return headerEnd < 0 ? all : all.Substring(headerEnd + 4);
                    }
                }
            }
        }

        private static void Capture(Form form, string filename)
        {
            form.Refresh();
            Pump(120);
            using (var image = new Bitmap(form.Width, form.Height))
            {
                form.DrawToBitmap(image, new Rectangle(0, 0, image.Width, image.Height));
                image.Save(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, filename), ImageFormat.Png);
            }
        }

        private static void EngineWindow()
        {
            string mapData = Path.Combine(frontend, "js", "map-data.js");
            var project = GameMapImporter.Import(DocumentIO.Read(mapData).Text, "窗口测试");
            var settings = new EditorSettings { WindowWidth = 1400, WindowHeight = 880 };
            using (var form = new EngineForm(settings, Path.Combine(work, "settings"), frontend, project, null))
            {
                form.Show();
                Pump(500);
                Equal("ch1.hall", form.SceneId, "entry scene selected");
                Check(form.Store != null, "store available");
                Equal(EngineModel.AsArray(project["scenes"]).Count, EngineModel.AsArray(form.Store.Project["scenes"]).Count, "all imported scenes in editor");

                var viewport = form.Viewport;
                Equal(20, viewport.HitTestGridRows(), "viewport reads tiles");
                viewport.Fit();
                Check(viewport.Zoom > 0.1, "fit sets zoom");

                var scene = EngineModel.AsObject(EngineModel.AsArray(form.Store.Project["scenes"])[0]);
                var desk = EngineModel.Nodes(scene).Find(delegate(Dictionary<string, object> n) { return EngineModel.AsString(n, "name") == "书桌"; });
                Check(desk != null, "desk node present");
                viewport.Select(EngineModel.AsString(desk, "id"));
                Equal(EngineModel.AsString(desk, "id"), viewport.SelectedId, "selection applied");
                Pump(60);

                double before = EngineModel.Num(desk, "x");
                viewport.MoveSelection(32, 0);
                var moved = EngineModel.ById(EngineModel.AsObject(EngineModel.AsArray(form.Store.Project["scenes"])[0]), EngineModel.AsString(desk, "id"));
                Equal(before + 32, EngineModel.Num(moved, "x"), "arrow-style move commits");
                Check(form.Store.CanUndo, "move is undoable");

                int nodeCount = EngineModel.Nodes(EngineModel.AsObject(EngineModel.AsArray(form.Store.Project["scenes"])[0])).Count;
                viewport.AddNode("prop", "barrel", 200, 200);
                Equal(nodeCount + 1, EngineModel.Nodes(EngineModel.AsObject(EngineModel.AsArray(form.Store.Project["scenes"])[0])).Count, "asset adds node");

                viewport.PaintChar = '#';
                viewport.Tool = EditorTool.Brush;
                viewport.PaintCellForTest(2, 2);
                var grid = new TileGrid(EngineModel.AsArray(EngineModel.AsObject(EngineModel.AsObject(EngineModel.AsArray(form.Store.Project["scenes"])[0])["base"])["tiles"]));
                Equal('#', grid.At(2, 2), "brush paints tile");

                form.SelectSceneForTest("ch1.cellar");
                Equal("ch1.cellar", form.SceneId, "scene switch");
                Pump(80);

                form.SelectSceneForTest("ch1.hall");
                form.SelectMenuForTest();
                Check(viewport.IsMenu && form.Hierarchy.IsMenu && form.Inspector.IsMenu, "主菜单入口切换视口、层级和检查器场景");
                Equal(3, form.Hierarchy.VisibleNodeCount, "主菜单层级列出三个固定按钮");
                Equal(0, viewport.HitTestGridRows(), "主菜单画布不暴露瓦片网格");
                viewport.Fit();
                Capture(form, "engine-menu-dark.png");
                var menu = EngineModel.AsObject(form.Store.Project["menu"]);
                var menuNodes = EngineModel.AsArray(menu["nodes"]);
                var storyButton = EngineModel.AsObject(menuNodes.Find(delegate(object item)
                {
                    return EngineModel.AsString(EngineModel.AsObject(EngineModel.AsObject(item)["data"]), "target") == "btn-story";
                }));
                Check(storyButton != null, "主菜单剧情按钮节点已建立");
                viewport.Select(EngineModel.AsString(storyButton, "id"));
                Check(HasLabel(form.Inspector, "文本") && HasLabel(form.Inspector, "背景") && HasLabel(form.Inspector, "文字色"), "主菜单检查器提供文本和样式编辑项");
                double menuX = EngineModel.Num(storyButton, "x");
                viewport.MoveSelection(32, 16);
                var movedMenuButton = EngineModel.ById(EngineModel.AsObject(form.Store.Project["menu"]), EngineModel.AsString(storyButton, "id"));
                Equal(menuX + 32, EngineModel.Num(movedMenuButton, "x"), "主菜单画布拖动事务更新 menu.nodes");
                form.SelectSceneForTest("ch1.hall");
                form.SelectMenuForTest();
                Check(viewport.IsMenu, "主菜单可重复切换打开");
                form.SelectSceneForTest("ch1.hall");
                viewport.Fit();
                Capture(form, "engine-editor-dark.png");

                var hall = EngineModel.AsObject(EngineModel.AsArray(form.Store.Project["scenes"])[0]);
                var deskNode = EngineModel.Nodes(hall).Find(delegate(Dictionary<string, object> n)
                {
                    return EngineModel.AsString(n, "type") == "prop" && EngineModel.AsString(n, "name") == "书桌";
                });
                viewport.Select(EngineModel.AsString(deskNode, "id"));
                viewport.ZoomTo(1.0);
                viewport.CenterOnSelection();
                Pump(120);
                Capture(form, "engine-editor-selected.png");

                settings.Theme = "Light";
                form.ApplyThemeForTest();
                Pump(120);
                Capture(form, "engine-editor-light.png");

                form.Store.MarkSaved();
                form.Close();
                Pump(50);
            }
        }
    }
}
