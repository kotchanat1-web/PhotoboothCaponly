// DEC-028: prints through the normal Windows printer driver, so any printer Windows knows can be used (DNP DS-RX1 first).
// Started once per request by src/main/drivers/printer/windows.ts. Built by scripts/build-print.mjs (C# 5, part of Windows).
//
//   stdin   one line: the request {"cmd":"list"|"status"|"setup"|"print", ...}; while printing a second line "cancel" stops it
//   stdout  JSON lines: {"problem":"paper_out"|...|null} while printing, and one last line {"ok":true,...} or {"ok":false,"error":"..."}
//
// "devmode" is the Windows form of the settings chosen in the driver's own window (paper, 2-inch cut, colours), base64.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Printing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class Program
{
    const int PollMs = 500;
    static readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    static readonly Stream output = Console.OpenStandardOutput();
    static volatile bool cancelled;
    static volatile bool sent;
    static volatile string failure;

    [STAThread]
    static int Main()
    {
        Application.EnableVisualStyles();
        try
        {
            var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            var req = json.Deserialize<Dictionary<string, object>>(input.ReadLine());
            var result = Run(req, input);
            result["ok"] = true;
            Send(result);
            return 0;
        }
        catch (Exception e)
        {
            Send(new Dictionary<string, object> { { "ok", false }, { "error", Explain(e) } });
            return 1;
        }
    }

    static Dictionary<string, object> Run(Dictionary<string, object> req, StreamReader input)
    {
        string printer = Text(req, "printer");
        switch (Text(req, "cmd"))
        {
            case "list":
                // the .NET list hides errors, so ask something that fails loudly when the print service is off
                return new Dictionary<string, object> { { "printers", Win.Printers() } };
            case "status":
            {
                var r = new Dictionary<string, object> { { "problem", Win.PrinterProblem(printer) } };
                return r;
            }
            case "setup":
            {
                byte[] devmode = Win.Dialog(printer, Bytes(req, "devmode"), new IntPtr(Convert.ToInt64(Text(req, "owner") ?? "0")));
                if (devmode == null) return new Dictionary<string, object> { { "changed", false } };
                var r = Paper(printer, devmode);
                r["changed"] = true;
                r["devmode"] = Convert.ToBase64String(devmode);
                return r;
            }
            case "preset":
            {
                // CHG-071: 4x6 / 2x6 (cut in the middle) set from Photobooth itself, without the driver's window
                string cut;
                byte[] devmode = Preset.Make(printer, Bytes(req, "devmode"), Text(req, "size"), out cut);
                var r = Paper(printer, devmode);
                r["devmode"] = Convert.ToBase64String(devmode);
                r["cut"] = cut;
                return r;
            }
            case "print":
                new Thread(() => { if (input.ReadLine() == "cancel") cancelled = true; }) { IsBackground = true }.Start();
                return Print(req, printer);
        }
        throw new Exception("unknown request");
    }

    /// <summary>The paper these settings lead to, in inches.</summary>
    static Dictionary<string, object> Paper(string printer, byte[] devmode)
    {
        var page = Settings(printer, devmode).DefaultPageSettings;
        return new Dictionary<string, object> { { "paper", page.PaperSize.PaperName }, { "width", page.Bounds.Width / 100.0 }, { "height", page.Bounds.Height / 100.0 } };
    }

    static PrinterSettings Settings(string printer, byte[] devmode)
    {
        var s = new PrinterSettings { PrinterName = printer };
        if (!s.IsValid) throw new Exception("printer_missing");
        // the driver checks the saved settings and fills in what a newer driver version added
        byte[] merged = Win.Merge(printer, devmode);
        IntPtr h = Marshal.AllocHGlobal(merged.Length);
        try
        {
            Marshal.Copy(merged, 0, h, merged.Length);
            s.SetHdevmode(h);
            s.DefaultPageSettings.SetHdevmode(h);
        }
        finally { Marshal.FreeHGlobal(h); }
        s.Copies = 1; // copies are pages of one job, so no driver can lose or double them
        return s;
    }

    // ------------------------------------------------------------------------------------------ printing

    static Dictionary<string, object> Print(Dictionary<string, object> req, string printer)
    {
        string title = Text(req, "title");
        int copies = Number(req, "copies", 1);
        int left = copies;
        bool two = Text(req, "size") == "2x6";
        bool page = Text(req, "size") == "a3"; // DEC-058: a newspaper page on an inkjet
        string fit = Text(req, "fit") ?? "auto";
        int timeoutMs = Number(req, "timeoutMs", 0);
        var r = new Dictionary<string, object>();
        var watcher = new Thread(() => Watch(printer, title, timeoutMs)) { IsBackground = true };

        using (var image = new Bitmap(Text(req, "file")))
        using (var doc = new PrintDocument())
        {
            doc.PrinterSettings = Settings(printer, Bytes(req, "devmode"));
            doc.DefaultPageSettings = doc.PrinterSettings.DefaultPageSettings;
            doc.DocumentName = title;
            doc.PrintController = new StandardPrintController(); // no "printing page 1" window over the booth
            if (Text(req, "toFile") != null) { doc.PrinterSettings.PrintToFile = true; doc.PrinterSettings.PrintFileName = Text(req, "toFile"); }
            if (Number(req, "testPaperW", 0) > 0) doc.DefaultPageSettings.PaperSize = new PaperSize("test", Number(req, "testPaperW", 0), Number(req, "testPaperH", 0));
            doc.PrintPage += (s, e) =>
            {
                if (cancelled || failure != null) { failure = failure ?? "cancelled"; e.Cancel = true; return; }
                if (page) r["filled"] = DrawPage(e, image, fit);
                else Draw(e, image, two);
                r["paperWidth"] = e.PageBounds.Width / 100.0;
                r["paperHeight"] = e.PageBounds.Height / 100.0;
                e.HasMorePages = --left > 0;
            };
            watcher.Start();
            try { doc.Print(); }
            catch (Exception) { if (failure == null) throw; } // the job was taken out while it was still being sent
        }

        sent = true;
        watcher.Join();
        if (failure != null) throw new Exception(failure);
        return r;
    }

    /// <summary>
    /// Follows the job in the queue of Windows until the printer has taken it all: "printed" must not be said earlier,
    /// and an empty paper tray is fixed by staff while the job simply goes on.
    /// </summary>
    static void Watch(string printer, string title, int timeoutMs)
    {
        var start = DateTime.UtcNow;
        var givenUp = DateTime.MaxValue;
        string told = null;
        try
        {
            for (;; Thread.Sleep(PollMs))
            {
                // a job for a printer that is gone can stay "deleting" for hours; do not wait for that
                if (failure != null && givenUp == DateTime.MaxValue) givenUp = DateTime.UtcNow;
                if (givenUp != DateTime.MaxValue && (DateTime.UtcNow - givenUp).TotalSeconds > 5) return;
                bool all = sent; // asked before looking, or a job sent in between would count as finished
                uint flags;
                uint id = Win.FindJob(printer, title, out flags);
                if (id == 0 || (flags & (Win.JOB_PRINTED | Win.JOB_COMPLETE)) != 0)
                {
                    if (all) return;
                    if (id == 0) continue;
                }
                if ((flags & (Win.JOB_DELETING | Win.JOB_DELETED)) != 0) { if (failure == null && (flags & Win.JOB_PRINTED) == 0) failure = "job_deleted"; continue; }
                string problem = Win.JobProblem(flags) ?? Win.PrinterProblem(printer);
                if (problem != told) Send(new Dictionary<string, object> { { "problem", problem } });
                told = problem;
                bool late = timeoutMs > 0 && (DateTime.UtcNow - start).TotalMilliseconds > timeoutMs;
                if (failure == null && (cancelled || late))
                {
                    // otherwise these pictures would come out in front of the next guest
                    failure = cancelled ? "cancelled" : problem ?? "too_slow";
                    Win.DeleteJob(printer, id);
                }
            }
        }
        catch (Exception e) { failure = Explain(e); }
    }

    static void Draw(PrintPageEventArgs e, Bitmap image, bool two)
    {
        var g = e.Graphics;
        g.PageUnit = GraphicsUnit.Display; // 1/100 inch on a printer
        // 0,0 is the corner of the printable area; go to the corner of the paper
        g.TranslateTransform(-e.PageSettings.HardMarginX, -e.PageSettings.HardMarginY);
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.Half;
        g.CompositingQuality = CompositingQuality.HighQuality;

        float w = e.PageBounds.Width, h = e.PageBounds.Height;
        if (w > h) // the same paper lying on its side
        {
            g.TranslateTransform(w, 0);
            g.RotateTransform(90);
            float t = w; w = h; h = t;
        }
        // photo paper is a few hundredths larger than 4x6 so that nothing white is left at the edge: fill it.
        // On much larger paper (trying things out on an office printer) print in real size in the middle.
        float s = Layout.Fills(w, h) ? Math.Max(w / 400f, h / 600f) : 1f;
        g.TranslateTransform((w - 400 * s) / 2, (h - 600 * s) / 2);
        g.ScaleTransform(s, s);
        if (!two) g.DrawImage(image, Fit(image, 0, 400));
        else
        {
            // two equal strips, the printer cuts between them
            g.DrawImage(image, Fit(image, 0, 200));
            g.DrawImage(image, Fit(image, 200, 200));
        }
    }

    /// <summary>
    /// DEC-058: a whole newspaper page on A3 (any paper works: the page keeps its shape).
    /// fill = cover the whole paper (for a borderless setting); fit = all of the page inside what the printer can reach;
    /// auto = fill when the driver can print to the edges, else fit. Returns whether it filled.
    /// </summary>
    static bool DrawPage(PrintPageEventArgs e, Bitmap image, string fit)
    {
        var g = e.Graphics;
        g.PageUnit = GraphicsUnit.Display;
        g.TranslateTransform(-e.PageSettings.HardMarginX, -e.PageSettings.HardMarginY);
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.Half;
        g.CompositingQuality = CompositingQuality.HighQuality;

        float w = e.PageBounds.Width, h = e.PageBounds.Height;
        // the printable area is given for the paper standing upright, whatever the orientation setting
        RectangleF area = e.PageSettings.PrintableArea;
        if (w > h)
        {
            g.TranslateTransform(w, 0);
            g.RotateTransform(90);
            float t = w; w = h; h = t;
        }
        if (area.Width > w || area.Height > h || area.Width <= 0 || area.Height <= 0) area = new RectangleF(0, 0, w, h);
        bool edges = area.Width >= w * 0.98f && area.Height >= h * 0.98f;
        bool fill = fit == "fill" || (fit != "fit" && edges);
        RectangleF box = fill ? new RectangleF(0, 0, w, h) : area;
        float s = fill ? Math.Max(box.Width / image.Width, box.Height / image.Height) : Math.Min(box.Width / image.Width, box.Height / image.Height);
        float iw = image.Width * s, ih = image.Height * s;
        g.DrawImage(image, new RectangleF(box.X + (box.Width - iw) / 2, box.Y + (box.Height - ih) / 2, iw, ih));
        return fill;
    }

    /// <summary>The frame sizes are exactly 2:3 and 1:3, so this is the whole slot; guards against stretched faces otherwise.</summary>
    static RectangleF Fit(Bitmap image, float x, float width)
    {
        float s = Math.Min(width / image.Width, 600f / image.Height);
        float w = image.Width * s, h = image.Height * s;
        return new RectangleF(x + (width - w) / 2, (600 - h) / 2, w, h);
    }

    // ------------------------------------------------------------------------------------------ small things

    static string Explain(Exception e)
    {
        var w = e as Win32Exception;
        if (w != null)
        {
            if (w.NativeErrorCode == 1722 || w.NativeErrorCode == 1060 || w.NativeErrorCode == 1062) return "spooler_off";
            if (w.NativeErrorCode == 1801) return "printer_missing";
        }
        if (e is InvalidPrinterException) return "printer_missing";
        return e.Message;
    }

    static string Text(Dictionary<string, object> d, string key)
    {
        object v;
        return d.TryGetValue(key, out v) ? v as string : null;
    }

    static byte[] Bytes(Dictionary<string, object> d, string key)
    {
        string s = Text(d, key);
        return string.IsNullOrEmpty(s) ? null : Convert.FromBase64String(s);
    }

    static int Number(Dictionary<string, object> d, string key, int otherwise)
    {
        object v;
        return d.TryGetValue(key, out v) && v is int ? (int)v : otherwise;
    }

    static void Send(object o)
    {
        byte[] b = new UTF8Encoding(false).GetBytes(json.Serialize(o) + "\n");
        try { output.Write(b, 0, b.Length); output.Flush(); }
        catch (IOException) { } // Photobooth is gone; the job itself goes on in Windows
    }
}

/// <summary>
/// CHG-071: printer settings through the Windows print schema — the same choices staff make in the driver's window.
/// Paper: the single 4x6 sheet the driver offers; cut: the driver's cutter feature (DNP: "2 inch cut").
/// </summary>
static class Preset
{
    static readonly System.Xml.Linq.XNamespace psf = "http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework";
    const string Psk = "http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords";

    public static byte[] Make(string printer, byte[] devmode, string size, out string cut)
    {
        if (size != "4x6" && size != "2x6") throw new Exception("only 4x6 and 2x6 can be set here");
        using (var server = new System.Printing.LocalPrintServer())
        using (var queue = server.GetPrintQueue(printer))
        {
            var conv = new System.Printing.Interop.PrintTicketConverter(printer, System.Printing.Interop.PrintTicketConverter.MaxPrintSchemaVersion);
            var start = devmode != null ? conv.ConvertDevModeToPrintTicket(devmode) : (queue.UserPrintTicket ?? queue.DefaultPrintTicket);
            var caps = System.Xml.Linq.XDocument.Load(queue.GetPrintCapabilitiesAsXml());
            var now = System.Xml.Linq.XDocument.Load(start.GetXmlStream());
            var wanted = new List<System.Xml.Linq.XElement>();

            // the paper: a single 6x4 sheet (not "x 2"); the one set now if it already is one
            var paper = Feature(caps, Psk, "PageMediaSize");
            if (paper == null) throw new Exception("the printer offers no paper sizes");
            var sheets = paper.Elements(psf + "Option").Where(IsSingle4x6).ToList();
            if (sheets.Count == 0) throw new Exception("the printer has no 4x6 paper");
            string current = Chosen(now, "PageMediaSize");
            var sheet = sheets.FirstOrDefault(o => (string)o.Attribute("name") == current)
                ?? sheets.FirstOrDefault(o => !Local((string)o.Attribute("name")).StartsWith("PR", StringComparison.OrdinalIgnoreCase))
                ?? sheets[0];
            wanted.Add(Choice(paper, sheet));

            // the cutter: off for 4x6, the 2 inch cut for 2x6
            cut = null;
            var cutter = caps.Root.Elements(psf + "Feature").FirstOrDefault(f => Local((string)f.Attribute("name")).IndexOf("CUT", StringComparison.OrdinalIgnoreCase) >= 0);
            if (cutter != null)
            {
                var options = cutter.Elements(psf + "Option").ToList();
                var two = options.FirstOrDefault(o => Local((string)o.Attribute("name")).Replace("_", "").IndexOf("2INCH", StringComparison.OrdinalIgnoreCase) >= 0);
                var off = options.FirstOrDefault(o => Local((string)o.Attribute("name")).IndexOf("STANDARD", StringComparison.OrdinalIgnoreCase) >= 0) ?? options.FirstOrDefault(o => o != two);
                var pick = size == "2x6" ? two : off;
                if (pick != null)
                {
                    wanted.Add(Choice(cutter, pick));
                    cut = Display(pick) ?? Local((string)pick.Attribute("name"));
                }
            }
            if (size == "2x6" && cut == null) throw new Exception("no_cutter");

            // borderless where the driver has the choice
            var border = Feature(caps, Psk, "PageBorderless");
            var none = border == null ? null : border.Elements(psf + "Option").FirstOrDefault(o => Local((string)o.Attribute("name")) == "Borderless");
            if (none != null) wanted.Add(Choice(border, none));

            var delta = new System.Xml.Linq.XDocument(new System.Xml.Linq.XElement(psf + "PrintTicket", caps.Root.Attributes().Where(a => a.IsNamespaceDeclaration || a.Name.LocalName == "version"), wanted));
            var ms = new MemoryStream();
            delta.Save(ms);
            ms.Position = 0;
            var result = queue.MergeAndValidatePrintTicket(start, new System.Printing.PrintTicket(ms)).ValidatedPrintTicket;
            byte[] made = conv.ConvertPrintTicketToDevMode(result, System.Printing.Interop.BaseDevModeType.UserDefault);
            if (cut != null && !DnpCut(queue.QueueDriver.Name, made, size == "2x6")) cut += " (no DNP switch)";
            return made;
        }
    }

    /// <summary>
    /// The DS-RX1 driver (1.1.1.0) cuts only when its own plug-in settings say so too: the last number of its private block
    /// ("MSFT", 124 bytes, version 4), which its window sets when staff press OK and the print schema never touches.
    /// Found by comparing the settings before and after OK; the printer cut once this was 1.
    /// </summary>
    static bool DnpCut(string driver, byte[] devmode, bool on)
    {
        if (driver == null || !driver.StartsWith("DS-RX1", StringComparison.OrdinalIgnoreCase)) return true; // other printers: the schema is enough
        int size = BitConverter.ToUInt16(devmode, 68), extra = BitConverter.ToUInt16(devmode, 70);
        for (int o = size; o + 12 <= size + extra && o + 12 <= devmode.Length; o += 4)
        {
            int len = BitConverter.ToInt32(devmode, o);
            if (len != 124 || o + len > devmode.Length || Encoding.ASCII.GetString(devmode, o + 4, 4) != "TFSM" || BitConverter.ToInt32(devmode, o + 8) != 4) continue;
            BitConverter.GetBytes(on ? 1 : 0).CopyTo(devmode, o + len - 4);
            return true;
        }
        return false;
    }

    static System.Xml.Linq.XElement Feature(System.Xml.Linq.XDocument d, string ns, string local)
    {
        return d.Root.Elements(psf + "Feature").FirstOrDefault(f => Resolve(f, (string)f.Attribute("name")) == "{" + ns + "}" + local);
    }

    static string Chosen(System.Xml.Linq.XDocument ticket, string local)
    {
        var f = Feature(ticket, Psk, local);
        var o = f == null ? null : f.Element(psf + "Option");
        return o == null ? null : (string)o.Attribute("name");
    }

    static System.Xml.Linq.XElement Choice(System.Xml.Linq.XElement feature, System.Xml.Linq.XElement option)
    {
        return new System.Xml.Linq.XElement(psf + "Feature", new System.Xml.Linq.XAttribute("name", (string)feature.Attribute("name")), new System.Xml.Linq.XElement(psf + "Option", new System.Xml.Linq.XAttribute("name", (string)option.Attribute("name"))));
    }

    static bool IsSingle4x6(System.Xml.Linq.XElement option)
    {
        string name = (Local((string)option.Attribute("name")) + " " + (Display(option) ?? "")).Replace(" ", "").ToLowerInvariant();
        if (name.Contains("x2")) return false; // two prints on one sheet
        double w = Microns(option, "MediaSizeWidth"), h = Microns(option, "MediaSizeHeight");
        double a = Math.Min(w, h), b = Math.Max(w, h);
        return a > 98000 && a < 106000 && b > 149000 && b < 158000;
    }

    static double Microns(System.Xml.Linq.XElement option, string local)
    {
        foreach (var p in option.Elements(psf + "ScoredProperty"))
        {
            if (Resolve(p, (string)p.Attribute("name")) != "{" + Psk + "}" + local) continue;
            var v = p.Element(psf + "Value");
            double d;
            if (v != null && double.TryParse(v.Value, System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out d)) return d;
        }
        return 0;
    }

    static string Display(System.Xml.Linq.XElement option)
    {
        foreach (var p in option.Elements(psf + "Property"))
            if (((string)p.Attribute("name") ?? "").EndsWith("DisplayName")) { var v = p.Element(psf + "Value"); if (v != null) return v.Value; }
        return null;
    }

    static string Resolve(System.Xml.Linq.XElement at, string qname)
    {
        if (qname == null) return null;
        int i = qname.IndexOf(':');
        if (i < 0) return qname;
        var ns = at.GetNamespaceOfPrefix(qname.Substring(0, i));
        return ns == null ? qname : "{" + ns.NamespaceName + "}" + qname.Substring(i + 1);
    }

    static string Local(string qname)
    {
        if (qname == null) return "";
        int i = qname.IndexOf(':');
        return i < 0 ? qname : qname.Substring(i + 1);
    }
}

static class Layout
{
    /// <summary>4x6 photo paper including the few hundredths of an inch that are cut off</summary>
    public static bool Fills(float w, float h)
    {
        return w >= 380 && w <= 440 && h >= 570 && h <= 660;
    }
}

/// <summary>The few things System.Drawing cannot do, straight from winspool.</summary>
static class Win
{
    public const uint JOB_DELETING = 0x4, JOB_PRINTED = 0x80, JOB_DELETED = 0x100, JOB_COMPLETE = 0x1000;
    const int DM_OUT_BUFFER = 2, DM_IN_PROMPT = 4, DM_IN_BUFFER = 8;

    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool OpenPrinter(string name, out IntPtr h, IntPtr defaults);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool ClosePrinter(IntPtr h);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern int DocumentProperties(IntPtr owner, IntPtr h, string device, IntPtr output, IntPtr input, int mode);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool GetPrinter(IntPtr h, int level, IntPtr buffer, int size, out int needed);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool EnumJobs(IntPtr h, int first, int count, int level, IntPtr buffer, int size, out int needed, out int returned);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool GetJob(IntPtr h, uint job, int level, IntPtr buffer, int size, out int needed);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool SetJob(IntPtr h, uint job, int level, IntPtr data, int command);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool EnumPrinters(int flags, string name, int level, IntPtr buffer, int size, out int needed, out int returned);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct PRINTER_INFO_4 { public string Name; public string Server; public uint Attributes; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct PRINTER_INFO_2
    {
        public string Server, Name, Share, Port, Driver, Comment, Location;
        public IntPtr DevMode;
        public string SepFile, Processor, Datatype, Parameters;
        public IntPtr Security;
        public uint Attributes, Priority, DefaultPriority, StartTime, UntilTime, Status, Jobs, AveragePPM;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct JOB_INFO_1
    {
        public uint JobId;
        public string Printer, Machine, User, Document, Datatype, StatusText;
        public uint Status, Priority, Position, TotalPages, PagesPrinted;
        public ushort y, mo, dow, d, h, mi, s, ms;
    }

    static T With<T>(string printer, Func<IntPtr, T> f)
    {
        IntPtr h;
        if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw new Win32Exception();
        try { return f(h); }
        finally { ClosePrinter(h); }
    }

    public static List<string> Printers()
    {
        const int LOCAL = 2, CONNECTIONS = 4;
        int needed, count;
        if (!EnumPrinters(LOCAL | CONNECTIONS, null, 4, IntPtr.Zero, 0, out needed, out count) && Marshal.GetLastWin32Error() != 122) throw new Win32Exception();
        var list = new List<string>();
        if (needed == 0) return list;
        IntPtr b = Marshal.AllocHGlobal(needed);
        try
        {
            if (!EnumPrinters(LOCAL | CONNECTIONS, null, 4, b, needed, out needed, out count)) throw new Win32Exception();
            int size = Marshal.SizeOf(typeof(PRINTER_INFO_4));
            for (int i = 0; i < count; i++) list.Add(((PRINTER_INFO_4)Marshal.PtrToStructure(b + i * size, typeof(PRINTER_INFO_4))).Name);
        }
        finally { Marshal.FreeHGlobal(b); }
        list.Sort(StringComparer.CurrentCultureIgnoreCase);
        return list;
    }

    /// <summary>null = ready as far as Windows knows</summary>
    public static string PrinterProblem(string printer)
    {
        return With(printer, h =>
        {
            int needed;
            GetPrinter(h, 2, IntPtr.Zero, 0, out needed);
            if (Marshal.GetLastWin32Error() != 122) throw new Win32Exception();
            IntPtr b = Marshal.AllocHGlobal(needed);
            try
            {
                if (!GetPrinter(h, 2, b, needed, out needed)) throw new Win32Exception();
                var p = (PRINTER_INFO_2)Marshal.PtrToStructure(b, typeof(PRINTER_INFO_2));
                return PrinterProblem(p.Status, p.Attributes);
            }
            finally { Marshal.FreeHGlobal(b); }
        });
    }

    static string PrinterProblem(uint s, uint attributes)
    {
        if ((s & 0x10) != 0) return "paper_out";
        if ((s & 0x8) != 0) return "paper_jam";
        if ((s & 0x400000) != 0) return "door_open";
        if ((s & 0x40000) != 0) return "ribbon_out";
        if ((s & 0x80) != 0 || (s & 0x1000) != 0 || (attributes & 0x400) != 0) return "offline"; // offline, not available, "use printer offline"
        if ((s & 0x1) != 0) return "paused";
        if ((s & 0x40) != 0) return "paper_problem";
        if ((s & 0x100000) != 0) return "needs_attention";
        if ((s & 0x2) != 0) return "error";
        return null;
    }

    public static string JobProblem(uint s)
    {
        if ((s & 0x40) != 0) return "paper_out";
        if ((s & 0x20) != 0) return "offline";
        if ((s & 0x400) != 0) return "needs_attention";
        if ((s & 0x1) != 0) return "paused";
        if ((s & 0x2) != 0 || (s & 0x200) != 0) return "error";
        return null;
    }

    /// <summary>0 = not in the queue any more</summary>
    public static uint FindJob(string printer, string title, out uint flags)
    {
        uint f = 0;
        uint id = With(printer, h =>
        {
            for (;;)
            {
                int needed, count;
                EnumJobs(h, 0, 1000, 1, IntPtr.Zero, 0, out needed, out count);
                if (needed == 0) return 0u;
                IntPtr b = Marshal.AllocHGlobal(needed);
                try
                {
                    if (!EnumJobs(h, 0, 1000, 1, b, needed, out needed, out count))
                    {
                        if (Marshal.GetLastWin32Error() == 122) continue; // another job came in between
                        throw new Win32Exception();
                    }
                    int size = Marshal.SizeOf(typeof(JOB_INFO_1));
                    for (int i = 0; i < count; i++)
                    {
                        var j = (JOB_INFO_1)Marshal.PtrToStructure(b + i * size, typeof(JOB_INFO_1));
                        if (j.Document != title) continue;
                        f = j.Status;
                        return j.JobId;
                    }
                    return 0u;
                }
                finally { Marshal.FreeHGlobal(b); }
            }
        });
        flags = f;
        return id;
    }

    static bool FindJobById(IntPtr h, uint id)
    {
        int needed;
        GetJob(h, id, 1, IntPtr.Zero, 0, out needed);
        return needed > 0;
    }

    public static void DeleteJob(string printer, uint id)
    {
        With(printer, h =>
        {
            // JOB_CONTROL_DELETE; failing because it just came out is fine, anything else staff must know
            if (!SetJob(h, id, 0, IntPtr.Zero, 5) && FindJobById(h, id)) throw new Exception("cancel_failed");
            return true;
        });
    }

    public static byte[] Merge(string printer, byte[] devmode) { return Properties(printer, devmode, IntPtr.Zero, DM_OUT_BUFFER); }

    /// <summary>The driver's own settings window; null = closed with Cancel.</summary>
    public static byte[] Dialog(string printer, byte[] devmode, IntPtr owner) { return Properties(printer, devmode, owner, DM_OUT_BUFFER | DM_IN_PROMPT); }

    static byte[] Properties(string printer, byte[] devmode, IntPtr owner, int mode)
    {
        return With(printer, h =>
        {
            int size = DocumentProperties(owner, h, printer, IntPtr.Zero, IntPtr.Zero, 0);
            if (size <= 0) throw new Win32Exception();
            IntPtr o = Marshal.AllocHGlobal(size), i = IntPtr.Zero;
            try
            {
                if (devmode != null)
                {
                    i = Marshal.AllocHGlobal(Math.Max(size, devmode.Length));
                    Marshal.Copy(devmode, 0, i, devmode.Length);
                    mode |= DM_IN_BUFFER;
                }
                int r = DocumentProperties(owner, h, printer, o, i, mode);
                if (r < 0) throw new Win32Exception();
                if (r != 1) return null; // IDCANCEL
                var b = new byte[size];
                Marshal.Copy(o, b, 0, size);
                return b;
            }
            finally
            {
                Marshal.FreeHGlobal(o);
                if (i != IntPtr.Zero) Marshal.FreeHGlobal(i);
            }
        });
    }
}
