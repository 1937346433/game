using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml.Serialization;

namespace AbyssCode
{
    public enum TextEncodingKind { Utf8, Utf8Bom, Utf16LE, Utf16BE }
    public enum UnsavedDecision { Save, Discard, Cancel }
    public sealed class FileSnapshot
    {
        public string Text;
        public string Eol;
        public TextEncodingKind EncodingKind;
        public string Stamp;
    }
    public static class DocumentIO
    {
        public const int MaxFileBytes = 8 * 1024 * 1024;
        public static string Normalize(string text) { return text.Replace("\r\n", "\n").Replace('\r', '\n'); }
        public static Encoding EncodingFor(TextEncodingKind kind)
        {
            switch (kind)
            {
                case TextEncodingKind.Utf8Bom: return new UTF8Encoding(true, true);
                case TextEncodingKind.Utf16LE: return new UnicodeEncoding(false, true, true);
                case TextEncodingKind.Utf16BE: return new UnicodeEncoding(true, true, true);
                default: return new UTF8Encoding(false, true);
            }
        }
        public static string Stamp(byte[] bytes)
        {
            using (SHA256 sha = SHA256.Create()) return Convert.ToBase64String(sha.ComputeHash(bytes));
        }
        public static string DiskStamp(string path) { return File.Exists(path) ? Stamp(ReadBytes(path)) : null; }
        private static byte[] ReadBytes(string path)
        {
            using (FileStream stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                if (stream.Length > MaxFileBytes) throw new IOException("文件超过 8 MB，请使用专门的大文件编辑工具。");
                using (MemoryStream data = new MemoryStream())
                {
                    byte[] buffer = new byte[65536]; int count;
                    while ((count = stream.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        if (data.Length + count > MaxFileBytes) throw new IOException("读取期间文件超过 8 MB。");
                        data.Write(buffer, 0, count);
                    }
                    return data.ToArray();
                }
            }
        }
        public static FileSnapshot Read(string path)
        {
            byte[] bytes = ReadBytes(path); int offset = 0;
            TextEncodingKind kind = TextEncodingKind.Utf8;
            if (bytes.Length >= 4 && ((bytes[0] == 0xff && bytes[1] == 0xfe && bytes[2] == 0 && bytes[3] == 0) || (bytes[0] == 0 && bytes[1] == 0 && bytes[2] == 0xfe && bytes[3] == 0xff)))
                throw new IOException("暂不支持 UTF-32。请先转换为 UTF-8 或 UTF-16。");
            if (bytes.Length >= 3 && bytes[0] == 0xef && bytes[1] == 0xbb && bytes[2] == 0xbf) { kind = TextEncodingKind.Utf8Bom; offset = 3; }
            else if (bytes.Length >= 2 && bytes[0] == 0xff && bytes[1] == 0xfe) { kind = TextEncodingKind.Utf16LE; offset = 2; }
            else if (bytes.Length >= 2 && bytes[0] == 0xfe && bytes[1] == 0xff) { kind = TextEncodingKind.Utf16BE; offset = 2; }
            string raw;
            try { raw = EncodingFor(kind).GetString(bytes, offset, bytes.Length - offset); }
            catch (DecoderFallbackException) { throw new IOException("文件不是有效的 UTF-8 / UTF-16 文本；为避免乱码和数据损坏，未打开此文件。"); }
            if (raw.IndexOf('\0') >= 0) throw new IOException("文件包含二进制内容，不能作为代码文本打开。");
            string eol = raw.Contains("\r\n") ? "\r\n" : raw.Contains("\n") ? "\n" : raw.Contains("\r") ? "\r" : Environment.NewLine;
            return new FileSnapshot { Text = Normalize(raw), Eol = eol, EncodingKind = kind, Stamp = Stamp(bytes) };
        }
        public static string WriteAtomic(string path, string text, TextEncodingKind kind, string eol)
        {
            return WriteAtomic(path, text, kind, eol, null, false);
        }
        public static string WriteAtomic(string path, string text, TextEncodingKind kind, string eol, string expectedStamp, bool verifyStamp)
        {
            path = Path.GetFullPath(path);
            if (eol != "\n" && eol != "\r\n" && eol != "\r") throw new ArgumentException("无效的换行格式。");
            if (!Enum.IsDefined(typeof(TextEncodingKind), kind)) throw new ArgumentException("无效的文本编码。");
            if (text.IndexOf('\0') >= 0) throw new IOException("代码文本不能包含 NUL 字符。");
            string directory = Path.GetDirectoryName(path);
            if (!Directory.Exists(directory)) throw new DirectoryNotFoundException("目标文件夹不存在。");
            string temporary = Path.Combine(directory, "." + Path.GetFileName(path) + "." + Guid.NewGuid().ToString("N") + ".tmp");
            string output = Normalize(text).Replace("\n", eol);
            Encoding encoding = EncodingFor(kind);
            byte[] preamble = encoding.GetPreamble();
            if ((long)encoding.GetByteCount(output) + preamble.Length > MaxFileBytes) throw new IOException("保存结果超过 8 MiB，未修改原文件。");
            byte[] content = encoding.GetBytes(output);
            byte[] all = new byte[preamble.Length + content.Length];
            Buffer.BlockCopy(preamble, 0, all, 0, preamble.Length); Buffer.BlockCopy(content, 0, all, preamble.Length, content.Length);
            try
            {
                using (FileStream stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                { stream.Write(all, 0, all.Length); stream.Flush(true); }
                if (verifyStamp)
                {
                    string actualStamp = DiskStamp(path);
                    if (actualStamp != expectedStamp) throw new FileConflictException(actualStamp);
                }
                if (File.Exists(path)) File.Replace(temporary, path, null);
                else File.Move(temporary, path);
                return Stamp(all);
            }
            finally { if (File.Exists(temporary)) File.Delete(temporary); }
        }
    }
    public sealed class EditSnapshot
    {
        public string Text;
        public int Start;
        public int Length;
        public EditSnapshot(string text, int start, int length) { Text = text; Start = start; Length = length; }
    }
    public sealed class TextHistory
    {
        private readonly List<EditSnapshot> undo = new List<EditSnapshot>();
        private readonly List<EditSnapshot> redo = new List<EditSnapshot>();
        private DateTime lastChange = DateTime.MinValue;
        private bool grouping;
        public bool CanUndo { get { return undo.Count > 0; } }
        public bool CanRedo { get { return redo.Count > 0; } }
        public void Reset() { undo.Clear(); redo.Clear(); BreakGroup(); }
        public void BreakGroup() { grouping = false; lastChange = DateTime.MinValue; }
        public void Record(EditSnapshot before, string after)
        {
            if (before.Text == after) return;
            bool simple = Math.Abs(before.Text.Length - after.Length) <= 2 && before.Length == 0;
            if (!(grouping && simple && DateTime.UtcNow - lastChange < TimeSpan.FromMilliseconds(650))) undo.Add(before);
            redo.Clear(); grouping = simple; lastChange = DateTime.UtcNow; Trim(undo);
        }
        public EditSnapshot Undo(EditSnapshot current)
        {
            if (!CanUndo) return null; redo.Add(current); EditSnapshot target = undo[undo.Count - 1]; undo.RemoveAt(undo.Count - 1); BreakGroup(); return target;
        }
        public EditSnapshot Redo(EditSnapshot current)
        {
            if (!CanRedo) return null; undo.Add(current); EditSnapshot target = redo[redo.Count - 1]; redo.RemoveAt(redo.Count - 1); BreakGroup(); return target;
        }
        private static void Trim(List<EditSnapshot> items)
        {
            long total = 0; for (int i = 0; i < items.Count; i++) total += items[i].Text.Length * 2L;
            while (items.Count > 1 && (items.Count > 100 || total > 16 * 1024 * 1024)) { total -= items[0].Text.Length * 2L; items.RemoveAt(0); }
        }
    }
    public sealed class SearchOptions
    {
        public bool MatchCase;
        public bool WholeWord;
        public bool Regex;
    }
    public sealed class SearchHit
    {
        public int Start;
        public int Length;
        internal Match Match;
    }
    public static class SearchService
    {
        public static List<SearchHit> FindAll(string text, string query, SearchOptions options)
        {
            List<SearchHit> hits = new List<SearchHit>();
            if (String.IsNullOrEmpty(query)) return hits;
            if (query.Length > 10000) throw new ArgumentException("查找内容过长。");
            string pattern = options.Regex ? query : Regex.Escape(query);
            if (options.WholeWord) pattern = @"(?<![\p{L}\p{N}_])(?:" + pattern + @")(?![\p{L}\p{N}_])";
            Regex regex = new Regex(pattern, RegexOptions.CultureInvariant | RegexOptions.Multiline | (options.MatchCase ? RegexOptions.None : RegexOptions.IgnoreCase), TimeSpan.FromMilliseconds(200));
            foreach (Match match in regex.Matches(text))
            {
                if (hits.Count >= 10000) throw new ArgumentException("匹配超过 10,000 条，请缩小查找范围。");
                hits.Add(new SearchHit { Start = match.Index, Length = match.Length, Match = match });
            }
            return hits;
        }
        public static string Replacement(SearchHit hit, string replacement, bool regex) { return regex ? hit.Match.Result(replacement) : replacement; }
        public static string ReplaceAll(string text, List<SearchHit> hits, string replacement, bool regex)
        {
            StringBuilder output = new StringBuilder(); int cursor = 0;
            foreach (SearchHit hit in hits)
            {
                output.Append(text, cursor, hit.Start - cursor); output.Append(Replacement(hit, replacement, regex)); cursor = hit.Start + hit.Length;
                if (output.Length > 8 * 1024 * 1024) throw new ArgumentException("替换结果过大，操作已取消。");
            }
            output.Append(text, cursor, text.Length - cursor);
            if (output.Length > 8 * 1024 * 1024) throw new ArgumentException("替换结果过大，操作已取消。");
            return output.ToString();
        }
    }
    public sealed class EditorSettings
    {
        public int Version = 1;
        public string Theme = "Dark";
        public string FontFamily = "Consolas";
        public float FontSize = 13;
        public bool WordWrap;
        public string ProjectPath = "";
        public List<string> RecentFiles = new List<string>();
        public int WindowWidth = 1400;
        public int WindowHeight = 900;
        public bool Maximized;
        public static EditorSettings Load(string directory)
        {
            try
            {
                string path = Path.Combine(directory, "settings.xml");
                if (!File.Exists(path)) return new EditorSettings();
                using (FileStream stream = File.OpenRead(path))
                {
                    EditorSettings settings = (EditorSettings)new XmlSerializer(typeof(EditorSettings)).Deserialize(stream);
                    if (settings.Version != 1) return new EditorSettings();
                    if (settings.Theme != "Light") settings.Theme = "Dark";
                    if (String.IsNullOrWhiteSpace(settings.FontFamily)) settings.FontFamily = "Consolas";
                    settings.FontSize = Math.Max(8, Math.Min(40, Single.IsNaN(settings.FontSize) ? 13 : settings.FontSize));
                    settings.WindowWidth = Math.Max(1000, Math.Min(3000, settings.WindowWidth)); settings.WindowHeight = Math.Max(650, Math.Min(2000, settings.WindowHeight));
                    if (settings.RecentFiles == null) settings.RecentFiles = new List<string>();
                    if (settings.RecentFiles.Count > 12) settings.RecentFiles.RemoveRange(12, settings.RecentFiles.Count - 12);
                    return settings;
                }
            }
            catch { return new EditorSettings(); }
        }
        public void Save(string directory)
        {
            Directory.CreateDirectory(directory);
            string path = Path.Combine(directory, "settings.xml"), temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                using (FileStream stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write)) new XmlSerializer(typeof(EditorSettings)).Serialize(stream, this);
                if (File.Exists(path)) File.Replace(temporary, path, null); else File.Move(temporary, path);
            }
            finally { if (File.Exists(temporary)) File.Delete(temporary); }
        }
    }
}
