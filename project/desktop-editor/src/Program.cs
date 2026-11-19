using System;
using System.Collections.Generic;
using System.IO;
using System.Windows.Forms;

namespace AbyssCode
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += delegate(object sender, System.Threading.ThreadExceptionEventArgs e)
            { MessageBox.Show(e.Exception.Message, "Abyss Engine — 操作失败", MessageBoxButtons.OK, MessageBoxIcon.Error); };
            try
            {
                string settingsDirectory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AbyssEngine");
                EditorSettings settings = EditorSettings.Load(settingsDirectory);
                string frontend = ProjectFiles.DefaultProjectDirectory();
                string projectFile = null;
                bool import = false;
                for (int i = 0; i < args.Length; i++)
                {
                    if (args[i] == "--frontend" && i + 1 < args.Length) frontend = Path.GetFullPath(args[++i]);
                    else if (args[i] == "--project" && i + 1 < args.Length) projectFile = Path.GetFullPath(args[++i]);
                    else if (args[i] == "--import") import = true;
                    else if (args[i] == "--help" || args[i] == "-h")
                    {
                        MessageBox.Show("AbyssEngine.exe [--frontend <游戏前端目录>] [--project <工程文件>] [--import]\n\n" +
                            "不带 --project 时会尝试读取 projects\\main.json；不存在则从 js\\map-data.js 导入现有地图。\n" +
                            "依赖 Windows 与 .NET Framework 4.8。", "Abyss Engine 启动参数");
                        return 0;
                    }
                }
                if (string.IsNullOrEmpty(frontend) || !Directory.Exists(frontend)) frontend = ProjectFiles.DefaultProjectDirectory();
                if (projectFile == null) projectFile = ResolveDefaultProject(frontend);

                Dictionary<string, object> project = null;
                if (!import && projectFile != null && File.Exists(projectFile))
                {
                    try { project = EngineModel.ParseProject(DocumentIO.Read(projectFile).Text); }
                    catch (Exception error)
                    {
                        if (MessageBox.Show("工程文件无法读取：\n" + error.Message + "\n\n是否改从游戏地图重新导入？", "打开工程失败", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes)
                            return 1;
                        project = null;
                    }
                }
                if (project == null && import) projectFile = null;
                if (project == null)
                {
                    string mapData = Path.Combine(frontend, "js", "map-data.js");
                    if (File.Exists(mapData))
                    {
                        try
                        {
                            project = GameMapImporter.Import(DocumentIO.Read(mapData).Text, "深渊回响 · 场景工程");
                            projectFile = null;
                        }
                        catch (Exception error)
                        {
                            if (MessageBox.Show("从游戏地图导入失败：\n" + error.Message + "\n\n是否新建空白工程？", "导入失败", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes)
                                return 1;
                        }
                    }
                }
                if (project == null) { project = EngineForm.CreateEmptyProject(); projectFile = null; }

                using (var form = new EngineForm(settings, settingsDirectory, frontend, project, projectFile)) Application.Run(form);
                return 0;
            }
            catch (Exception error)
            {
                MessageBox.Show(error.Message, "Abyss Engine 无法启动", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
        }

        private static string ResolveDefaultProject(string frontend)
        {
            string local = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "projects", "main.json"));
            if (File.Exists(local)) return local;
            if (!string.IsNullOrEmpty(frontend))
            {
                string beside = Path.Combine(frontend, "abyss-project.json");
                if (File.Exists(beside)) return beside;
            }
            return null;
        }
    }
}
