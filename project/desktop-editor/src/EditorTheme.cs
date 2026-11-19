using System;
using System.Drawing;
using System.Windows.Forms;

namespace AbyssCode
{
    public sealed class EditorTheme
    {
        public Color Background, Surface, Foreground, Muted, Accent, Border, Keyword, Literal, Comment, Number;
        public static EditorTheme For(string name)
        {
            if (name == "Light") return new EditorTheme {
                Background = Color.FromArgb(255, 255, 255), Surface = Color.FromArgb(242, 244, 247),
                Foreground = Color.FromArgb(35, 40, 49), Muted = Color.FromArgb(105, 114, 129),
                Accent = Color.FromArgb(36, 99, 186), Border = Color.FromArgb(218, 223, 230),
                Keyword = Color.FromArgb(128, 49, 158), Literal = Color.FromArgb(151, 71, 35),
                Comment = Color.FromArgb(62, 122, 67), Number = Color.FromArgb(26, 115, 129) };
            return new EditorTheme {
                Background = Color.FromArgb(26, 29, 35), Surface = Color.FromArgb(34, 38, 46),
                Foreground = Color.FromArgb(219, 225, 235), Muted = Color.FromArgb(132, 145, 164),
                Accent = Color.FromArgb(101, 175, 255), Border = Color.FromArgb(51, 58, 71),
                Keyword = Color.FromArgb(192, 145, 236), Literal = Color.FromArgb(225, 174, 131),
                Comment = Color.FromArgb(116, 161, 111), Number = Color.FromArgb(132, 204, 190) };
        }
        public void Apply(Control control)
        {
            control.BackColor = control is RichTextBox || control is TextBox || control is TreeView ? Background : Surface;
            control.ForeColor = Foreground;
            ToolStrip strip = control as ToolStrip;
            if (strip != null) strip.Renderer = new ToolStripProfessionalRenderer(new ThemeColorTable(this));
            foreach (Control child in control.Controls) Apply(child);
        }
        private sealed class ThemeColorTable : ProfessionalColorTable
        {
            private readonly EditorTheme theme;
            public ThemeColorTable(EditorTheme theme) { this.theme = theme; UseSystemColors = false; }
            public override Color ToolStripDropDownBackground { get { return theme.Surface; } }
            public override Color ImageMarginGradientBegin { get { return theme.Surface; } }
            public override Color ImageMarginGradientMiddle { get { return theme.Surface; } }
            public override Color ImageMarginGradientEnd { get { return theme.Surface; } }
            public override Color MenuItemSelected { get { return theme.Border; } }
            public override Color MenuItemBorder { get { return theme.Accent; } }
            public override Color MenuBorder { get { return theme.Border; } }
            public override Color MenuItemPressedGradientBegin { get { return theme.Border; } }
            public override Color MenuItemPressedGradientEnd { get { return theme.Border; } }
            public override Color MenuStripGradientBegin { get { return theme.Surface; } }
            public override Color MenuStripGradientEnd { get { return theme.Surface; } }
            public override Color ToolStripGradientBegin { get { return theme.Surface; } }
            public override Color ToolStripGradientMiddle { get { return theme.Surface; } }
            public override Color ToolStripGradientEnd { get { return theme.Surface; } }
            public override Color StatusStripGradientBegin { get { return theme.Surface; } }
            public override Color StatusStripGradientEnd { get { return theme.Surface; } }
        }
    }
}
