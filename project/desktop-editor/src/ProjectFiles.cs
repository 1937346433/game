using System;
using System.Collections.Generic;
using System.IO;

namespace AbyssCode
{
    public sealed class FileConflictException : IOException
    {
        public string CurrentStamp { get; private set; }
        public FileConflictException(string currentStamp) : base("磁盘文件已被其他程序修改或删除，尚未覆盖。") { CurrentStamp = currentStamp; }
    }
    public sealed class ProjectEntry
    {
        public string FullPath;
        public string Name;
        public bool IsDirectory;
    }
    public static class ProjectFiles
    {
        private static readonly HashSet<string> Excluded = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        { ".git", ".svn", ".hg", ".codebuddy", "node_modules", "bin", "obj", ".vs", "__pycache__" };
        public const int MaxEntries = 2000;
        public static List<ProjectEntry> Children(string directory, out bool truncated)
        {
            List<ProjectEntry> entries = new List<ProjectEntry>();
            truncated = false;
            foreach (string path in Directory.EnumerateFileSystemEntries(directory))
            {
                string name = Path.GetFileName(path);
                if (Excluded.Contains(name)) continue;
                FileAttributes attributes;
                try { attributes = File.GetAttributes(path); }
                catch (IOException) { continue; }
                catch (UnauthorizedAccessException) { continue; }
                if ((attributes & (FileAttributes.System | FileAttributes.Hidden | FileAttributes.ReparsePoint)) != 0) continue;
                if (entries.Count >= MaxEntries) { truncated = true; break; }
                entries.Add(new ProjectEntry { FullPath = Path.GetFullPath(path), Name = name, IsDirectory = (attributes & FileAttributes.Directory) != 0 });
            }
            entries.Sort(delegate(ProjectEntry a, ProjectEntry b)
            {
                if (a.IsDirectory != b.IsDirectory) return a.IsDirectory ? -1 : 1;
                return StringComparer.OrdinalIgnoreCase.Compare(a.Name, b.Name);
            });
            return entries;
        }
        public static string DefaultProjectDirectory()
        {
            string cursor = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory);
            for (int i = 0; i < 8; i++)
            {
                string candidate = Path.Combine(cursor, "frontend");
                if (Directory.Exists(candidate)) return candidate;
                DirectoryInfo parent = Directory.GetParent(cursor);
                if (parent == null) break;
                cursor = parent.FullName;
            }
            return Environment.CurrentDirectory;
        }
        public static void ValidateName(string name)
        {
            if (String.IsNullOrWhiteSpace(name) || name == "." || name == ".." || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || name.EndsWith(".", StringComparison.Ordinal) || name.EndsWith(" ", StringComparison.Ordinal))
                throw new ArgumentException("请输入有效的单个文件夹名称，不能包含路径或尾随空格、句点。");
        }
    }
}
