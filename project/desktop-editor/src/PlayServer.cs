using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

namespace AbyssCode
{
    /// <summary>
    /// 本地静态服务器 + 试玩桥接页。
    /// 桥接页加载游戏自身的 editor-model.js，用其中的 PUBLISHED_KEY 写入运行包，
    /// 再跳转到 index.html?edited=1，从而不复制、不硬编码游戏侧存储键。
    /// </summary>
    public sealed class PlayServer : IDisposable
    {
        private static readonly Dictionary<string, string> ContentTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".html", "text/html; charset=utf-8" }, { ".js", "application/javascript; charset=utf-8" },
            { ".css", "text/css; charset=utf-8" }, { ".json", "application/json; charset=utf-8" },
            { ".png", "image/png" }, { ".jpg", "image/jpeg" }, { ".jpeg", "image/jpeg" },
            { ".svg", "image/svg+xml" }, { ".gif", "image/gif" }, { ".ico", "image/x-icon" },
            { ".woff", "font/woff" }, { ".woff2", "font/woff2" }, { ".txt", "text/plain; charset=utf-8" }
        };

        private readonly string root;
        private readonly string bridgeHtml;
        private readonly string validateHtml;
        private TcpListener listener;
        private Thread acceptThread;
        private volatile bool running;

        public int Port { get; private set; }
        public string Url { get { return "http://127.0.0.1:" + Port + "/__bridge.html"; } }
        public string Root { get { return root; } }

        public PlayServer(string frontendRoot, string bundleJson)
        {
            root = Path.GetFullPath(frontendRoot);
            bridgeHtml = BuildBridge(bundleJson);
            validateHtml = BuildValidator(bundleJson);
        }

        /// <summary>用游戏自身的 validate/compileScene 校验导出的工程，结果写入 data-result。</summary>
        private static string BuildValidator(string bundleJson)
        {
            string safe = bundleJson.Replace("</", "<\\/");
            var sb = new StringBuilder();
            sb.Append("<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><title>校验中</title></head><body>");
            sb.Append("<pre id=\"result\">pending</pre>");
            sb.Append("<script src=\"js/core.js\"></script>");
            sb.Append("<script src=\"js/world.js\"></script>");
            sb.Append("<script src=\"js/map.js\"></script>");
            sb.Append("<script src=\"js/story.js\"></script>");
            sb.Append("<script src=\"js/story-data.js\"></script>");
            sb.Append("<script src=\"js/editor-model.js\"></script>");
            sb.Append("<script type=\"application/json\" id=\"bundle\">").Append(safe).Append("</script>");
            sb.Append("<script>(function(){var out=document.getElementById('result');var problems=[];");
            sb.Append("try{var M=window.AbyssEditorModel,G=window.G;");
            sb.Append("if(!M||!G||!G.Map)throw new Error('scripts not loaded');");
            sb.Append("var bundle=JSON.parse(document.getElementById('bundle').textContent);");
            sb.Append("M.validate(bundle.project);");
            sb.Append("bundle.project.scenes.forEach(function(s){var def=M.compileScene(s);G.Map.define(s.id,def,true);});");
            sb.Append("problems=G.Map.errors()||[];}catch(e){problems=[e.message];}");
            sb.Append("var status=problems.length?('FAIL:'+problems.join(' | ')):'OK';");
            sb.Append("out.textContent=status;document.title=status;document.body.setAttribute('data-result',status);})();</script>");
            sb.Append("</body></html>");
            return sb.ToString();
        }

        private static string BuildBridge(string bundleJson)
        {
            string safe = bundleJson.Replace("</", "<\\/");
            var sb = new StringBuilder();
            sb.Append("<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><title>Abyss Code 试玩</title>");
            sb.Append("<style>html,body{margin:0;height:100%;background:#0d1117;color:#dbe1eb;font:14px 'Microsoft YaHei UI',sans-serif}");
            sb.Append("main{height:100%;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:12px}");
            sb.Append("code{color:#65afff}</style></head><body><main><div>正在把工程发布到游戏运行时…</div>");
            sb.Append("<div id=\"msg\"></div></main>");
            sb.Append("<script src=\"js/editor-model.js\"></script>");
            sb.Append("<script type=\"application/json\" id=\"bundle\">").Append(safe).Append("</script>");
            sb.Append("<script>(function(){var msg=document.getElementById('msg');");
            sb.Append("try{var M=window.AbyssEditorModel;if(!M)throw new Error('js/editor-model.js 未加载');");
            sb.Append("var data=JSON.parse(document.getElementById('bundle').textContent);");
            sb.Append("localStorage.setItem(M.PUBLISHED_KEY,JSON.stringify(data));");
            sb.Append("location.replace('index.html?edited=1');}catch(e){msg.textContent='发布失败：'+e.message;}})();</script>");
            sb.Append("</body></html>");
            return sb.ToString();
        }

        public void Start()
        {
            if (running) return;
            listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start();
            Port = ((IPEndPoint)listener.LocalEndpoint).Port;
            running = true;
            acceptThread = new Thread(AcceptLoop) { IsBackground = true, Name = "AbyssCode.PlayServer" };
            acceptThread.Start();
        }

        private void AcceptLoop()
        {
            while (running)
            {
                TcpClient client;
                try { client = listener.AcceptTcpClient(); }
                catch (SocketException) { break; }
                catch (ObjectDisposedException) { break; }
                ThreadPool.QueueUserWorkItem(delegate(object state) { Handle((TcpClient)state); }, client);
            }
        }

        private void Handle(TcpClient client)
        {
            try
            {
                using (client)
                using (NetworkStream stream = client.GetStream())
                {
                    client.ReceiveTimeout = 5000;
                    string requestLine = ReadRequestLine(stream);
                    if (requestLine == null) return;
                    var parts = requestLine.Split(' ');
                    if (parts.Length < 2) { WriteResponse(stream, 400, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Bad Request")); return; }
                    string method = parts[0];
                    string path = parts[1];
                    if (method != "GET" && method != "HEAD")
                    {
                        WriteResponse(stream, 405, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Method Not Allowed"));
                        return;
                    }
                    int query = path.IndexOf('?');
                    if (query >= 0) path = path.Substring(0, query);
                    path = Uri.UnescapeDataString(path);
                    if (path == "/__bridge.html")
                    {
                        WriteResponse(stream, 200, "text/html; charset=utf-8", Encoding.UTF8.GetBytes(bridgeHtml), method == "HEAD");
                        return;
                    }
                    if (path == "/__validate.html")
                    {
                        WriteResponse(stream, 200, "text/html; charset=utf-8", Encoding.UTF8.GetBytes(validateHtml), method == "HEAD");
                        return;
                    }
                    if (path == "/" || path.Length == 0) path = "/index.html";
                    string relative = path.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
                    string full = Path.GetFullPath(Path.Combine(root, relative));
                    if (!full.StartsWith(root, StringComparison.OrdinalIgnoreCase) || !File.Exists(full))
                    {
                        WriteResponse(stream, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not Found: " + path), method == "HEAD");
                        return;
                    }
                    string ext = Path.GetExtension(full);
                    string type;
                    if (!ContentTypes.TryGetValue(ext, out type)) type = "application/octet-stream";
                    WriteResponse(stream, 200, type, File.ReadAllBytes(full), method == "HEAD");
                }
            }
            catch (IOException) { }
            catch (SocketException) { }
            catch (UnauthorizedAccessException) { }
        }

        private static string ReadRequestLine(NetworkStream stream)
        {
            var buffer = new byte[4096];
            var collected = new List<byte>();
            int total = 0;
            while (total < buffer.Length)
            {
                int read = stream.Read(buffer, 0, buffer.Length - total);
                if (read <= 0) break;
                for (int i = 0; i < read; i++) collected.Add(buffer[i]);
                total += read;
                string text = Encoding.ASCII.GetString(collected.ToArray());
                int end = text.IndexOf("\r\n", StringComparison.Ordinal);
                if (end >= 0) return text.Substring(0, end);
                if (total >= 4096) break;
            }
            return null;
        }

        private static void WriteResponse(NetworkStream stream, int status, string contentType, byte[] body)
        {
            WriteResponse(stream, status, contentType, body, false);
        }

        private static void WriteResponse(NetworkStream stream, int status, string contentType, byte[] body, bool headOnly)
        {
            string reason = status == 200 ? "OK" : status == 404 ? "Not Found" : status == 400 ? "Bad Request" : status == 405 ? "Method Not Allowed" : "Error";
            var header = new StringBuilder();
            header.Append("HTTP/1.1 ").Append(status).Append(' ').Append(reason).Append("\r\n");
            header.Append("Content-Type: ").Append(contentType).Append("\r\n");
            header.Append("Content-Length: ").Append(body.Length).Append("\r\n");
            header.Append("Cache-Control: no-store\r\n");
            header.Append("Connection: close\r\n\r\n");
            byte[] head = Encoding.ASCII.GetBytes(header.ToString());
            stream.Write(head, 0, head.Length);
            if (!headOnly) stream.Write(body, 0, body.Length);
            stream.Flush();
        }

        public void Stop()
        {
            running = false;
            try { if (listener != null) listener.Stop(); }
            catch (SocketException) { }
            listener = null;
        }

        public void Dispose() { Stop(); }
    }
}
