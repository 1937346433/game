using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace AbyssCode
{
    public sealed class JsParseException : Exception
    {
        public JsParseException(string message) : base(message) { }
    }

    /// <summary>
    /// 最小可用的 JavaScript 对象字面量解析器，覆盖 map-data.js 用到的子集：
    /// 字符串（单/双引号与转义）、数字、布尔、null、数组、对象、行/块注释与尾逗号。
    /// 不解析函数、表达式或模板字符串。
    /// </summary>
    public sealed class JsLiteral
    {
        private readonly string text;
        private int pos;

        private JsLiteral(string text) { this.text = text; }

        public int Position { get { return pos; } }

        public static JsLiteral Create(string text)
        {
            if (text == null) throw new JsParseException("输入为空");
            return new JsLiteral(text);
        }

        /// <summary>解析从 start 开始的单个字面量，返回后 Position 指向该字面量之后。</summary>
        public object ParseAt(int start)
        {
            pos = start;
            return ParseValue();
        }

        /// <summary>解析整个输入，要求末尾无多余内容。</summary>
        public static object Parse(string text)
        {
            var parser = Create(text);
            parser.SkipTrivia();
            object value = parser.ParseValue();
            parser.SkipTrivia();
            if (parser.pos < text.Length) throw new JsParseException("表达式末尾存在多余内容，位置 " + parser.pos);
            return value;
        }

        public void SkipTrivia()
        {
            while (pos < text.Length)
            {
                char c = text[pos];
                if (c == ' ' || c == '\t' || c == '\n' || c == '\r') { pos++; continue; }
                if (c == '/' && pos + 1 < text.Length && text[pos + 1] == '/')
                {
                    while (pos < text.Length && text[pos] != '\n') pos++;
                    continue;
                }
                if (c == '/' && pos + 1 < text.Length && text[pos + 1] == '*')
                {
                    int end = text.IndexOf("*/", pos + 2, StringComparison.Ordinal);
                    if (end < 0) throw new JsParseException("块注释未闭合");
                    pos = end + 2;
                    continue;
                }
                break;
            }
        }

        private char Peek()
        {
            if (pos >= text.Length) throw new JsParseException("输入在位置 " + pos + " 提前结束");
            return text[pos];
        }

        public object ParseValue()
        {
            SkipTrivia();
            char c = Peek();
            if (c == '{') return ParseObject();
            if (c == '[') return ParseArray();
            if (c == '"' || c == '\'') return ParseString();
            if (c == '-' || c == '+' || c == '.' || (c >= '0' && c <= '9')) return ParseNumber();
            return ParseWord();
        }

        private object ParseObject()
        {
            var result = EngineModel.Obj();
            pos++; // {
            SkipTrivia();
            if (Peek() == '}') { pos++; return result; }
            while (true)
            {
                SkipTrivia();
                string key = ParseKey();
                SkipTrivia();
                if (Peek() != ':') throw new JsParseException("对象缺少冒号，位置 " + pos);
                pos++;
                result[key] = ParseValue();
                SkipTrivia();
                char n = Peek();
                if (n == ',')
                {
                    pos++;
                    SkipTrivia();
                    if (Peek() == '}') { pos++; return result; }
                    continue;
                }
                if (n == '}') { pos++; return result; }
                throw new JsParseException("对象缺少逗号或右括号，位置 " + pos);
            }
        }

        private string ParseKey()
        {
            SkipTrivia();
            char c = Peek();
            if (c == '"' || c == '\'') return ParseString();
            int start = pos;
            while (pos < text.Length)
            {
                char k = text[pos];
                if (char.IsLetterOrDigit(k) || k == '_' || k == '$') pos++;
                else break;
            }
            if (pos == start) throw new JsParseException("对象键无效，位置 " + pos);
            return text.Substring(start, pos - start);
        }

        private object ParseArray()
        {
            var result = EngineModel.Arr();
            pos++; // [
            SkipTrivia();
            if (Peek() == ']') { pos++; return result; }
            while (true)
            {
                result.Add(ParseValue());
                SkipTrivia();
                char n = Peek();
                if (n == ',')
                {
                    pos++;
                    SkipTrivia();
                    if (Peek() == ']') { pos++; return result; }
                    continue;
                }
                if (n == ']') { pos++; return result; }
                throw new JsParseException("数组缺少逗号或右括号，位置 " + pos);
            }
        }

        private string ParseString()
        {
            char quote = Peek();
            pos++;
            var sb = new StringBuilder();
            while (pos < text.Length)
            {
                char c = text[pos];
                if (c == quote) { pos++; return sb.ToString(); }
                if (c == '\\')
                {
                    pos++;
                    if (pos >= text.Length) throw new JsParseException("字符串转义未完成");
                    char e = text[pos];
                    switch (e)
                    {
                        case 'n': sb.Append('\n'); break;
                        case 't': sb.Append('\t'); break;
                        case 'r': sb.Append('\r'); break;
                        case 'b': sb.Append('\b'); break;
                        case 'f': sb.Append('\f'); break;
                        case '0': sb.Append('\0'); break;
                        case '\\': sb.Append('\\'); break;
                        case '"': sb.Append('"'); break;
                        case '\'': sb.Append('\''); break;
                        case '/': sb.Append('/'); break;
                        case 'u':
                            if (pos + 4 >= text.Length) throw new JsParseException("Unicode 转义不完整");
                            sb.Append((char)Convert.ToInt32(text.Substring(pos + 1, 4), 16));
                            pos += 4;
                            break;
                        default: sb.Append(e); break;
                    }
                    pos++;
                    continue;
                }
                if (c == '\n' || c == '\r') throw new JsParseException("字符串中出现未转义换行");
                sb.Append(c);
                pos++;
            }
            throw new JsParseException("字符串未闭合");
        }

        private object ParseNumber()
        {
            int start = pos;
            if (Peek() == '-' || Peek() == '+') pos++;
            while (pos < text.Length)
            {
                char c = text[pos];
                if (char.IsDigit(c) || c == '.' || c == 'e' || c == 'E' || c == '+' || c == '-') pos++;
                else break;
            }
            string raw = text.Substring(start, pos - start);
            if (raw.Length == 0 || raw == "-" || raw == "+") throw new JsParseException("数字无效，位置 " + start);
            if (raw.Contains(".") || raw.Contains("e") || raw.Contains("E"))
                return double.Parse(raw, CultureInfo.InvariantCulture);
            return long.Parse(raw, CultureInfo.InvariantCulture);
        }

        private object ParseWord()
        {
            int start = pos;
            while (pos < text.Length && char.IsLetter(text[pos])) pos++;
            string word = text.Substring(start, pos - start);
            switch (word)
            {
                case "true": return true;
                case "false": return false;
                case "null": return null;
                case "undefined": return null;
                default: throw new JsParseException("无法识别的字面量：" + word);
            }
        }
    }
}
