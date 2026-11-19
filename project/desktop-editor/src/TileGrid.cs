using System;
using System.Collections.Generic;
using System.Drawing;

namespace AbyssCode
{
    /// <summary>地图瓦片网格，负责行列编辑、绘制与图例语义，不持有工程状态。</summary>
    public sealed class TileGrid
    {
        public const int Cell = 32;
        public readonly List<string> Rows = new List<string>();
        public int Width { get { return Rows.Count == 0 ? 0 : Rows[0].Length; } }
        public int Height { get { return Rows.Count; } }

        public TileGrid(IEnumerable<object> tiles)
        {
            if (tiles != null)
            {
                foreach (var item in tiles)
                {
                    var row = item as string;
                    if (row != null) Rows.Add(row);
                }
            }
        }

        public TileGrid CloneWith(List<string> rows)
        {
            var clone = new TileGrid(null);
            clone.Rows.AddRange(rows);
            return clone;
        }

        public List<object> ToArray()
        {
            var list = new List<object>();
            foreach (string row in Rows) list.Add(row);
            return list;
        }

        public static bool IsVoid(char c) { return c == ' ' || c == '_'; }
        public static bool IsWall(char c) { return c == '#'; }
        public static bool IsRegion(char c) { return c >= 'A' && c <= 'Z'; }
        public static bool IsFloor(char c) { return c == '.' || IsRegion(c); }

        public static Color CellColor(char c, bool dark)
        {
            if (IsWall(c)) return dark ? Color.FromArgb(72, 86, 106) : Color.FromArgb(146, 157, 172);
            if (IsVoid(c)) return dark ? Color.FromArgb(12, 15, 20) : Color.FromArgb(232, 236, 242);
            if (IsRegion(c)) return dark ? Color.FromArgb(46, 66, 76) : Color.FromArgb(186, 209, 217);
            return dark ? Color.FromArgb(30, 39, 47) : Color.FromArgb(206, 214, 224);
        }

        public static string LegendLabel(char c)
        {
            if (c == '#') return "墙";
            if (c == '.') return "地面";
            if (c == ' ' || c == '_') return "虚空";
            if (IsRegion(c)) return "区域 " + c;
            return "自定义 " + c;
        }

        public char At(int x, int y)
        {
            if (y < 0 || y >= Rows.Count) return ' ';
            string row = Rows[y];
            return x < 0 || x >= row.Length ? ' ' : row[x];
        }

        public bool InBounds(int x, int y) { return x >= 0 && y >= 0 && x < Width && y < Height; }

        public List<string> Set(int x, int y, char value)
        {
            var rows = new List<string>(Rows);
            if (y < 0 || y >= rows.Count || x < 0 || x >= rows[y].Length) return rows;
            rows[y] = rows[y].Substring(0, x) + value + rows[y].Substring(x + 1);
            return rows;
        }

        public List<string> PaintRect(int x0, int y0, int x1, int y1, char value)
        {
            var rows = new List<string>(Rows);
            int left = Math.Max(0, Math.Min(x0, x1)), right = Math.Min(Width - 1, Math.Max(x0, x1));
            int top = Math.Max(0, Math.Min(y0, y1)), bottom = Math.Min(rows.Count - 1, Math.Max(y0, y1));
            for (int y = top; y <= bottom; y++)
            {
                var chars = rows[y].ToCharArray();
                for (int x = left; x <= right; x++) chars[x] = value;
                rows[y] = new string(chars);
            }
            return rows;
        }

        public List<string> Fill(int x, int y, char value)
        {
            var rows = new List<string>(Rows);
            if (y < 0 || y >= rows.Count || x < 0 || x >= rows[y].Length) return rows;
            char target = rows[y][x];
            if (target == value) return rows;
            var queue = new Queue<Point>();
            var seen = new HashSet<long>();
            queue.Enqueue(new Point(x, y));
            char[][] grid = new char[rows.Count][];
            for (int i = 0; i < rows.Count; i++) grid[i] = rows[i].ToCharArray();
            while (queue.Count > 0)
            {
                Point p = queue.Dequeue();
                long key = ((long)p.Y << 32) + (uint)p.X;
                if (!seen.Add(key)) continue;
                if (p.X < 0 || p.Y < 0 || p.Y >= grid.Length || p.X >= grid[p.Y].Length) continue;
                if (grid[p.Y][p.X] != target) continue;
                grid[p.Y][p.X] = value;
                queue.Enqueue(new Point(p.X + 1, p.Y));
                queue.Enqueue(new Point(p.X - 1, p.Y));
                queue.Enqueue(new Point(p.X, p.Y + 1));
                queue.Enqueue(new Point(p.X, p.Y - 1));
            }
            for (int i = 0; i < rows.Count; i++) rows[i] = new string(grid[i]);
            return rows;
        }

        public List<string> InsertRow(int index)
        {
            var rows = new List<string>(Rows);
            int at = Math.Max(0, Math.Min(rows.Count, index));
            rows.Insert(at, new string('.', Math.Max(3, Width)));
            return rows;
        }

        public List<string> InsertColumn(int index)
        {
            var rows = new List<string>(Rows);
            int at = Math.Max(0, Math.Min(Width, index));
            for (int i = 0; i < rows.Count; i++) rows[i] = rows[i].Insert(at, ".");
            return rows;
        }

        public List<string> RemoveRow(int index)
        {
            var rows = new List<string>(Rows);
            if (rows.Count <= 3) throw new EngineValidationException("地图至少需要 3 行");
            if (index >= 0 && index < rows.Count) rows.RemoveAt(index);
            return rows;
        }

        public List<string> RemoveColumn(int index)
        {
            var rows = new List<string>(Rows);
            if (Width <= 3) throw new EngineValidationException("地图至少需要 3 列");
            for (int i = 0; i < rows.Count; i++) rows[i] = rows[i].Remove(index, 1);
            return rows;
        }
    }
}
