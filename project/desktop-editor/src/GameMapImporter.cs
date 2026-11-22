using System;
using System.Collections.Generic;

namespace AbyssCode
{
    /// <summary>
    /// 将现有游戏地图数据（map-data.js 中的 G.Map.define 声明）导入为引擎工程。
    /// 解析规则与 project/frontend/js/map.js 保持一致，确保导入结果可被同一运行时消费。
    /// </summary>
    public static class GameMapImporter
    {
        private const double Tile = 32.0;

        public static Dictionary<string, object> Import(string jsSource, string projectName)
        {
            if (string.IsNullOrWhiteSpace(jsSource)) throw new EngineValidationException("地图数据为空");
            var maps = ParseDefines(jsSource);
            if (maps.Count == 0) throw new EngineValidationException("未在数据中找到任何 G.Map.define 声明");

            string entry = FindEntry(jsSource);
            var catalog = EngineModel.Obj();
            catalog["entry"] = entry;
            var scenes = EngineModel.Arr();
            foreach (var pair in maps)
            {
                string id = pair.Key;
                var def = (Dictionary<string, object>)pair.Value;
                var parsed = ParseMap(id, def);
                var item = EngineModel.Obj();
                item["id"] = id;
                item["source"] = EngineModel.Clone(def);
                item["parsed"] = parsed;
                scenes.Add(item);
            }
            catalog["scenes"] = scenes;
            catalog["ui"] = EngineModel.Arr();
            return FromCatalog(catalog, projectName);
        }

        private static Dictionary<string, object> FromCatalog(Dictionary<string, object> catalog, string projectName)
        {
            var project = EngineModel.Obj();
            project["schemaVersion"] = 1;
            project["name"] = string.IsNullOrWhiteSpace(projectName) ? "深渊回响 · 场景工程" : projectName;
            project["entry"] = EngineModel.AsString(catalog, "entry");
            var outScenes = EngineModel.Arr();

            foreach (var item in EngineModel.AsArray(catalog["scenes"]))
            {
                var itemObj = EngineModel.AsObject(item);
                string id = EngineModel.AsString(itemObj, "id");
                var baseObj = (Dictionary<string, object>)EngineModel.Clone(EngineModel.AsObject(itemObj["source"]));
                var parsed = EngineModel.AsObject(itemObj["parsed"]);
                var scene = EngineModel.Obj();
                scene["id"] = id;
                scene["name"] = EngineModel.AsString(baseObj, "name") ?? id;
                scene["base"] = baseObj;
                scene["nodes"] = EngineModel.Arr();

                var markerIds = new Dictionary<string, string>(StringComparer.Ordinal);
                foreach (var mkPair in EngineModel.AsObject(parsed["markers"]))
                {
                    var p = EngineModel.AsObject(mkPair.Value);
                    var n = EngineModel.Node("marker", mkPair.Key, EngineModel.Num(p, "x"), EngineModel.Num(p, "y"));
                    EngineModel.AsObject(n["data"])["key"] = mkPair.Key;
                    EngineModel.AsObject(n["data"])["persistent"] = true;
                    markerIds[mkPair.Key] = EngineModel.AsString(n, "id");
                    EngineModel.AsArray(scene["nodes"]).Add(n);
                }

                foreach (var role in new[] { "spawn", "exit", "entry" })
                {
                    string parsedKey = role == "exit" ? "portal" : role == "entry" ? "enter" : "spawn";
                    var anchor = EngineModel.AsObject(parsed[parsedKey]);
                    var p = EngineModel.AsObject(anchor);
                    string name = role == "spawn" ? "玩家出生点" : role == "exit" ? "场景出口" : "入场位置";
                    var n = EngineModel.Node("anchor", name, EngineModel.Num(p, "x"), EngineModel.Num(p, "y"));
                    EngineModel.AsObject(n["data"])["role"] = role;
                    var at = baseObj.ContainsKey(role) ? baseObj[role] : null;
                    string mk = at is string ? ((string)at).StartsWith("marker:") ? ((string)at).Substring(7) : (string)at
                        : (role == "spawn" || role == "entry" ? "出生点" : "出口");
                    if (markerIds.ContainsKey(mk))
                    {
                        n["anchorId"] = markerIds[mk];
                        var m = EngineModel.ById(scene, (string)n["anchorId"]);
                        n["x"] = EngineModel.Num(n, "x") - EngineModel.Num(m, "x");
                        n["y"] = EngineModel.Num(n, "y") - EngineModel.Num(m, "y");
                    }
                    EngineModel.AsArray(scene["nodes"]).Add(n);
                }

                var props = EngineModel.AsArray(baseObj["props"]) ?? EngineModel.Arr();
                var parsedProps = EngineModel.AsArray(parsed["props"]) ?? EngineModel.Arr();
                for (int i = 0; i < props.Count; i++)
                {
                    var raw = EngineModel.AsObject(props[i]);
                    if (raw == null) continue;
                    var pp = EngineModel.AsObject(parsedProps[i]);
                    if (pp == null) continue;
                    var n = EngineModel.Node("prop", EngineModel.AsString(raw, "label") ?? EngineModel.KindLabel(EngineModel.AsString(raw, "kind") ?? "crate") + " " + (i + 1), EngineModel.Num(pp, "x"), EngineModel.Num(pp, "y"));
                    n["source"] = EngineModel.Clone(raw);
                    n["width"] = (EngineModel.Num(pp, "tw") > 0 ? EngineModel.Num(pp, "tw") : 1) * Tile;
                    n["height"] = (EngineModel.Num(pp, "th") > 0 ? EngineModel.Num(pp, "th") : 1) * Tile;
                    n["rotation"] = EngineModel.Num(pp, "rot") * 180.0 / Math.PI;
                    var at = raw["at"];
                    if (at is string)
                    {
                        string name = ((string)at).StartsWith("marker:") ? ((string)at).Substring(7) : (string)at;
                        if (markerIds.ContainsKey(name))
                        {
                            n["anchorId"] = markerIds[name];
                            var a = EngineModel.ById(scene, (string)n["anchorId"]);
                            n["x"] = EngineModel.Num(n, "x") - EngineModel.Num(a, "x");
                            n["y"] = EngineModel.Num(n, "y") - EngineModel.Num(a, "y");
                        }
                    }
                    var comps = EngineModel.AsObject(n["components"]);
                    var app = EngineModel.Obj();
                    app["kind"] = EngineModel.AsString(raw, "kind") ?? "crate";
                    app["color"] = EngineModel.AsString(raw, "color") ?? "";
                    if (raw.ContainsKey("h") && raw["h"] != null) app["height"] = raw["h"];
                    if (EngineModel.AsString(raw, "kind") == "chest")
                    {
                        app["chestStyle"] = EngineModel.AsString(raw, "chestStyle") ?? "oak";
                        app["emptyIf"] = EngineModel.AsString(raw, "emptyIf") ?? "";
                    }
                    comps["Appearance"] = app;
                    var collision = EngineModel.Obj();
                    collision["solid"] = !raw.ContainsKey("solid") || !(raw["solid"] is bool) || (bool)raw["solid"];
                    collision["pad"] = raw.ContainsKey("pad") ? raw["pad"] : 1.5;
                    collision["condition"] = EngineModel.AsString(raw, "solidIf") ?? "";
                    comps["Collision"] = collision;
                    if (raw.ContainsKey("lit") && raw["lit"] is bool && (bool)raw["lit"])
                    {
                        var light = EngineModel.Obj();
                        light["enabled"] = true;
                        comps["PointLight"] = light;
                    }
                    EngineModel.AsArray(scene["nodes"]).Add(n);
                }

                var spawns = EngineModel.AsArray(baseObj["spawns"]) ?? EngineModel.Arr();
                var parsedSpawns = EngineModel.AsArray(parsed["spawns"]) ?? EngineModel.Arr();
                for (int i = 0; i < spawns.Count; i++)
                {
                    var raw = EngineModel.AsObject(spawns[i]);
                    if (raw == null) continue;
                    var pp = EngineModel.AsObject(parsedSpawns[i]);
                    if (pp == null) continue;
                    var n = EngineModel.Node("spawn", EngineModel.EnemyLabel(EngineModel.AsString(raw, "kind") ?? "slime") + " " + (i + 1), EngineModel.Num(pp, "x"), EngineModel.Num(pp, "y"));
                    n["source"] = EngineModel.Clone(raw);
                    var spawn = EngineModel.Obj();
                    spawn["kind"] = EngineModel.AsString(raw, "kind") ?? "slime";
                    spawn["condition"] = EngineModel.AsString(raw, "cond") ?? "";
                    EngineModel.AsObject(n["components"])["Spawn"] = spawn;
                    EngineModel.AsArray(scene["nodes"]).Add(n);
                }

                baseObj["props"] = EngineModel.Arr();
                baseObj["spawns"] = EngineModel.Arr();
                baseObj["markers"] = EngineModel.Obj();
                outScenes.Add(scene);
            }

            project["scenes"] = outScenes;
            if (string.IsNullOrEmpty(project["entry"] as string) && outScenes.Count > 0)
                project["entry"] = EngineModel.AsString(EngineModel.AsObject(outScenes[0]), "id");
            EngineModel.Validate(project);
            return project;
        }

        private static Dictionary<string, Dictionary<string, object>> ParseDefines(string source)
        {
            var result = new Dictionary<string, Dictionary<string, object>>(StringComparer.Ordinal);
            var parser = JsLiteral.Create(source);
            int index = 0;
            const string marker = "G.Map.define";
            while (true)
            {
                index = source.IndexOf(marker, index, StringComparison.Ordinal);
                if (index < 0) break;
                int paren = source.IndexOf('(', index + marker.Length);
                if (paren < 0) break;
                int p = paren + 1;
                string mapId;
                try
                {
                    var idVal = parser.ParseAt(p);
                    mapId = idVal as string;
                    p = parser.Position;
                }
                catch (JsParseException)
                {
                    index = paren + 1;
                    continue;
                }
                if (mapId == null) { index = p; continue; }
                parser.SkipTrivia();
                p = parser.Position;
                if (p < source.Length && source[p] == ',') p++;
                Dictionary<string, object> def;
                try
                {
                    var defVal = parser.ParseAt(p);
                    def = defVal as Dictionary<string, object>;
                }
                catch (JsParseException)
                {
                    index = p;
                    continue;
                }
                if (def == null) { index = p; continue; }
                p = parser.Position;
                result[mapId] = def;
                index = p;
            }
            return result;
        }

        private static string FindEntry(string source)
        {
            int index = source.IndexOf("G.Map.config", StringComparison.Ordinal);
            if (index < 0) return null;
            int brace = source.IndexOf('{', index);
            if (brace < 0) return null;
            var parser = JsLiteral.Create(source);
            var value = parser.ParseAt(brace);
            var obj = EngineModel.AsObject(value);
            return EngineModel.AsString(obj, "entry");
        }

        private static Dictionary<string, object> ParseMap(string id, Dictionary<string, object> def)
        {
            var parsed = EngineModel.Obj();
            var tiles = EngineModel.AsArray(def["tiles"]) ?? EngineModel.Arr();
            var rows = new List<string>();
            for (int i = 0; i < tiles.Count; i++)
            {
                var row = tiles[i] as string;
                if (row != null) rows.Add(row);
            }
            // 允许首尾空行
            while (rows.Count > 0 && rows[0].Length == 0) rows.RemoveAt(0);
            while (rows.Count > 0 && rows[rows.Count - 1].Length == 0) rows.RemoveAt(rows.Count - 1);
            if (rows.Count == 0) throw new EngineValidationException("地图 " + id + " 的 tiles 为空");

            int H = rows.Count;
            int W = 0;
            for (int i = 0; i < H; i++) W = Math.Max(W, rows[i].Length);
            if (W < 3 || H < 3) throw new EngineValidationException("地图 " + id + " 太小（至少 3x3）");

            // 区域字母包围盒
            var boxes = new Dictionary<string, Dictionary<string, double>>(StringComparer.Ordinal);
            for (int ty = 0; ty < H; ty++)
            {
                string row = rows[ty];
                for (int tx = 0; tx < W; tx++)
                {
                    char ch = tx < row.Length ? row[tx] : ' ';
                    if (ch >= 'A' && ch <= 'Z')
                    {
                        var box = boxes.ContainsKey(ch.ToString()) ? boxes[ch.ToString()] : new Dictionary<string, double>();
                        if (!boxes.ContainsKey(ch.ToString()))
                        {
                            box["minTx"] = tx; box["minTy"] = ty; box["maxTx"] = tx; box["maxTy"] = ty;
                            boxes[ch.ToString()] = box;
                        }
                        else
                        {
                            box["minTx"] = Math.Min((double)box["minTx"], tx);
                            box["minTy"] = Math.Min((double)box["minTy"], ty);
                            box["maxTx"] = Math.Max((double)box["maxTx"], tx);
                            box["maxTy"] = Math.Max((double)box["maxTy"], ty);
                        }
                    }
                }
            }

            var roomsArr = EngineModel.Arr();
            var roomByName = EngineModel.Obj();
            var letters = new List<string>(boxes.Keys);
            letters.Sort();
            var roomNames = EngineModel.AsObject(def["rooms"]) ?? EngineModel.Obj();
            for (int i = 0; i < letters.Count; i++)
            {
                string key = letters[i];
                var bb = boxes[key];
                double w = bb["maxTx"] - bb["minTx"] + 1;
                double h = bb["maxTy"] - bb["minTy"] + 1;
                var room = EngineModel.Obj();
                room["key"] = key;
                room["name"] = EngineModel.AsString(roomNames, key) ?? key;
                room["x"] = bb["minTx"];
                room["y"] = bb["minTy"];
                room["w"] = w;
                room["h"] = h;
                room["cx"] = bb["minTx"] + w / 2.0;
                room["cy"] = bb["minTy"] + h / 2.0;
                room["index"] = i;
                roomsArr.Add(room);
                roomByName[(string)room["name"]] = room;
            }
            parsed["rooms"] = roomsArr;
            parsed["roomByName"] = roomByName;

            // 标记点
            var markers = EngineModel.Obj();
            var rawMarkers = EngineModel.AsObject(def["markers"]) ?? EngineModel.Obj();
            foreach (var mk in rawMarkers)
            {
                var p = ResolvePoint(mk.Value, parsed, id, "标记 " + mk.Key, null);
                if (p != null) markers[mk.Key] = p;
            }
            parsed["markers"] = markers;

            // 道具
            var props = EngineModel.Arr();
            var rawProps = EngineModel.AsArray(def["props"]) ?? EngineModel.Arr();
            for (int i = 0; i < rawProps.Count; i++)
            {
                var pr = EngineModel.AsObject(rawProps[i]);
                if (pr == null) continue;
                var pp = ResolvePoint(pr["at"], parsed, id, "道具 " + (EngineModel.AsString(pr, "kind") ?? i.ToString()), null);
                if (pp == null) continue;
                double tw = pr.ContainsKey("tw") ? EngineModel.Num(pr, "tw") : 1;
                double th = pr.ContainsKey("th") ? EngineModel.Num(pr, "th") : 1;
                var prop = EngineModel.Obj();
                prop["kind"] = EngineModel.AsString(pr, "kind") ?? "crate";
                prop["x"] = EngineModel.Num(pp, "x") + (pr.ContainsKey("dx") ? EngineModel.Num(pr, "dx") : 0);
                prop["y"] = EngineModel.Num(pp, "y") + (pr.ContainsKey("dy") ? EngineModel.Num(pr, "dy") : 0);
                prop["tw"] = tw;
                prop["th"] = th;
                prop["rot"] = pr.ContainsKey("rot") ? EngineModel.Num(pr, "rot") : 0;
                prop["h"] = pr.ContainsKey("h") ? pr["h"] : null;
                prop["color"] = EngineModel.AsString(pr, "color") ?? null;
                prop["solid"] = !pr.ContainsKey("solid") || !(pr["solid"] is bool) || (bool)pr["solid"];
                prop["solidIf"] = EngineModel.AsString(pr, "solidIf") ?? null;
                prop["label"] = EngineModel.AsString(pr, "label") ?? null;
                prop["chestStyle"] = EngineModel.AsString(pr, "chestStyle") ?? "oak";
                prop["emptyIf"] = EngineModel.AsString(pr, "emptyIf") ?? null;
                prop["chestEmpty"] = EngineModel.AsBool(pr, "chestEmpty");
                prop["open"] = EngineModel.AsBool(pr, "open");
                prop["lit"] = pr.ContainsKey("lit") && pr["lit"] is bool && (bool)pr["lit"];
                prop["pad"] = pr.ContainsKey("pad") ? pr["pad"] : 1.5;
                props.Add(prop);
            }
            parsed["props"] = props;

            // 出生点
            var spawns = EngineModel.Arr();
            var rawSpawns = EngineModel.AsArray(def["spawns"]) ?? EngineModel.Arr();
            for (int i = 0; i < rawSpawns.Count; i++)
            {
                var sp = EngineModel.AsObject(rawSpawns[i]);
                if (sp == null) continue;
                var spp = ResolvePoint(sp["at"], parsed, id, "出生点 " + (EngineModel.AsString(sp, "kind") ?? i.ToString()), null);
                if (spp == null) continue;
                var spawn = EngineModel.Obj();
                spawn["kind"] = EngineModel.AsString(sp, "kind") ?? "slime";
                spawn["x"] = EngineModel.Num(spp, "x");
                spawn["y"] = EngineModel.Num(spp, "y");
                spawn["cond"] = EngineModel.AsString(sp, "cond") ?? null;
                spawn["faceX"] = sp.ContainsKey("faceX") ? sp["faceX"] : null;
                spawn["faceY"] = sp.ContainsKey("faceY") ? sp["faceY"] : null;
                spawns.Add(spawn);
            }
            parsed["spawns"] = spawns;

            parsed["spawn"] = ResolvePoint(def.ContainsKey("spawn") ? def["spawn"] : null, parsed, id, "spawn", ResolveFallback(parsed, "spawn"));
            parsed["portal"] = ResolvePoint(def.ContainsKey("exit") ? def["exit"] : null, parsed, id, "exit", ResolveFallback(parsed, "portal"));
            parsed["enter"] = ResolvePoint(def.ContainsKey("entry") ? def["entry"] : null, parsed, id, "entry", EngineModel.AsObject(parsed["spawn"]));
            return parsed;
        }

        private static Dictionary<string, object> Point(double x, double y)
        {
            var p = EngineModel.Obj();
            p["x"] = x;
            p["y"] = y;
            return p;
        }

        private static Dictionary<string, object> ResolveFallback(Dictionary<string, object> parsed, string which)
        {
            var markers = EngineModel.AsObject(parsed["markers"]);
            string marker = which == "portal" ? "出口" : "出生点";
            if (markers.ContainsKey(marker)) return EngineModel.AsObject(markers[marker]);
            var rooms = EngineModel.AsArray(parsed["rooms"]);
            if (rooms.Count > 0)
            {
                var room = which == "portal" ? EngineModel.AsObject(rooms[rooms.Count - 1]) : EngineModel.AsObject(rooms[0]);
                return Point(EngineModel.Num(room, "cx") * Tile, EngineModel.Num(room, "cy") * Tile);
            }
            return Point(1.5 * Tile, 1.5 * Tile);
        }

        private static Dictionary<string, object> ResolvePoint(object at, Dictionary<string, object> parsed, string id, string what, Dictionary<string, object> fallback)
        {
            if (at == null) return fallback;
            if (at is string)
            {
                string name = ((string)at).StartsWith("marker:") ? ((string)at).Substring(7) : (string)at;
                var markers = EngineModel.AsObject(parsed["markers"]);
                if (markers.ContainsKey(name)) return EngineModel.AsObject(markers[name]);
                throw new EngineValidationException(id + "：" + what + " 引用了不存在的标记 \"" + name + "\"");
            }
            if (at is List<object>)
            {
                var list = (List<object>)at;
                if (list.Count < 2) throw new EngineValidationException(id + "：" + what + " 的坐标要写成 [x, y]");
                return Point(EngineModel.Num(list[0]) * Tile + Tile / 2.0, EngineModel.Num(list[1]) * Tile + Tile / 2.0);
            }
            if (at is Dictionary<string, object>)
            {
                var obj = (Dictionary<string, object>)at;
                if (obj.ContainsKey("room"))
                {
                    object roomObj = obj["room"];
                    Dictionary<string, object> room = null;
                    var roomLookup = EngineModel.AsObject(parsed["roomByName"]);
                    string roomName = roomObj as string;
                    if (roomName != null && roomLookup.ContainsKey(roomName)) room = EngineModel.AsObject(roomLookup[roomName]);
                    if (room == null && EngineModel.IsNum(roomObj))
                    {
                        int roomIndex = (int)EngineModel.Num(roomObj);
                        var allRooms = EngineModel.AsArray(parsed["rooms"]);
                        if (roomIndex >= 0 && roomIndex < allRooms.Count) room = EngineModel.AsObject(allRooms[roomIndex]);
                    }
                    if (room == null) throw new EngineValidationException(id + "：" + what + " 引用了不存在的房间 \"" + roomObj + "\"");
                    return Point(
                        EngineModel.Num(room, "cx") * Tile + (obj.ContainsKey("dx") ? EngineModel.Num(obj, "dx") : 0),
                        EngineModel.Num(room, "cy") * Tile + (obj.ContainsKey("dy") ? EngineModel.Num(obj, "dy") : 0));
                }
                if (obj.ContainsKey("x")) return Point(EngineModel.Num(obj, "x"), EngineModel.Num(obj, "y"));
            }
            throw new EngineValidationException(id + "：" + what + " 的写法无法识别");
        }
    }
}
