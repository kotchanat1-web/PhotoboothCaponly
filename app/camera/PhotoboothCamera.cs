// DEC-027: our own small camera program. Photobooth starts it in the background and talks to it over
// stdin/stdout, one JSON object per line; it opens no window and no network port and ends with Photobooth.
// The camera itself is handled by the MIT-licensed library of digiCamControl (CameraControl.Devices.dll).
// Built by scripts/build-camera.mjs with the C# 5 compiler that is part of Windows.
//
//   request  {"id":1,"cmd":"status"}            answer  {"id":1,"ok":true,"result":{...}} or {"id":1,"ok":false,"error":"..."}
//   events   {"event":"ready"|"receiving"|"photo"|"photo_failed"|"raw_skipped"|"log", ...}
//
//   --folder <dir>  save every photo there (Event mode); the camera also keeps it on its SD card
//   no --folder     photos go only where a "capture" request asks (unattended booth, the card is not used)
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using CameraControl.Devices;
using CameraControl.Devices.Classes;

static class Program
{
    const int ReconnectMs = 5000;
    const int LiveViewIdleMs = 10000;
    const int BusyRetryMs = 5000;

    static readonly object outLock = new object();
    static readonly object stateLock = new object();
    static readonly object transferLock = new object();
    static readonly object liveLock = new object();
    static readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    static readonly Dictionary<string, DateTime> logged = new Dictionary<string, DateTime>();
    static Stream output;
    static CameraDeviceManager manager;
    static readonly ManualResetEvent ready = new ManualResetEvent(false);
    static string folder;
    static SimCamera sim;

    /// <summary>a "capture" request waiting for its photo</summary>
    class Shot
    {
        public string File;
        public string Error;
        public readonly ManualResetEvent Done = new ManualResetEvent(false);
    }
    static Shot shot;
    static DateTime transferSince = DateTime.MaxValue;
    static DateTime frameAsked = DateTime.MinValue;
    static DateTime liveTried = DateTime.MinValue;
    static bool liveOn;
    static byte[] lastFrame;
    /// <summary>DEC-041: the size live view focus positions are given in (Nikon: the sensor's), from the last frame</summary>
    static int lvWidth, lvHeight;
    /// <summary>DEC-041: focused on the face just now → the shot must not focus again (it would pick the background)</summary>
    static DateTime focusedAt = DateTime.MinValue;
    const int FocusKeepsMs = 8000;

    [STAThread]
    static int Main(string[] args)
    {
        output = Console.OpenStandardOutput();
        // the Canon part of the library prints to the console, which would break the JSON lines
        Console.SetOut(TextWriter.Null);
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        AppDomain.CurrentDomain.UnhandledException += (s, e) =>
        {
            Emit("log", "level", "error", "message", "crashed: " + e.ExceptionObject);
            Environment.Exit(70); // no Windows error box on a booth; Photobooth starts this program again
        };
        for (int i = 0; i + 1 < args.Length; i++) if (args[i] == "--folder") folder = args[i + 1];

        new Thread(ReadRequests) { IsBackground = true, Name = "requests" }.Start();
        // the library reports this one as an error although it went well
        Log.LogError += e => LogLine((string)e.Message == "Wia initialized" ? "info" : "error", e.Message + (e.Exception == null ? "" : ": " + e.Exception.Message));

        string simPhoto = Environment.GetEnvironmentVariable("PHOTOBOOTH_SIM_CAMERA");
        manager = new CameraDeviceManager { DetectWebcams = false, LoadWiaDevices = false, UseExperimentalDrivers = true, DisableNativeDrivers = false };
        manager.CameraConnected += OnConnected;
        manager.PhotoCaptured += (s, e) => new Thread(() => Receive(e)) { IsBackground = true, Name = "photo" }.Start();

        // Canon reports through the message queue of the thread that opened it, so connecting stays on this thread
        if (!string.IsNullOrEmpty(simPhoto))
        {
            sim = new SimCamera(simPhoto);
            manager.AddDevice(new DeviceDescriptor { CameraDevice = sim });
        }
        else
        {
            Connect();
            var t = new System.Windows.Forms.Timer { Interval = ReconnectMs };
            t.Tick += (s, e) => { if (Camera() == null) { DropUnopened(); Connect(); } };
            t.Start();
        }
        new Thread(WatchLiveView) { IsBackground = true, Name = "live view" }.Start();
        ready.Set();
        Emit("ready");
        Application.Run();
        return 0;
    }

    static void Connect()
    {
        try { manager.ConnectToCamera(); }
        catch (Exception e) { LogLine("error", "connect: " + e.Message); }
    }

    /**
     * CHG-065: a Canon that could not be opened (asleep, still busy after being plugged in, EOS Utility had it) stays in the
     * library's list as "not connected", and the library never tries it again. Take it out, so the next round opens it anew.
     */
    static void DropUnopened()
    {
        foreach (var c in Copy(manager.ConnectedDevices))
        {
            if (c == null || c.IsConnected || !(c is CameraControl.Devices.Canon.CanonSDKBase)) continue;
            try { manager.ConnectedDevices.Remove(c); } catch (Exception) { }
            try { c.Close(); } catch (Exception) { }
            LogLine("info", "Canon camera did not open, trying again: " + c.DeviceName);
        }
    }

    static void OnConnected(ICameraDevice c)
    {
        // CHG-070: through Windows a Canon calls itself after the Windows driver ("MTP USB Device"); ask the camera for its model
        var canon = c as CameraControl.Devices.Canon.CanonSDKBase;
        if (canon != null && canon.Camera != null)
        {
            try
            {
                string model = canon.Camera.ProductName;
                if (!string.IsNullOrEmpty(model)) c.DeviceName = model.Trim();
            }
            catch (Exception e) { LogLine("error", "camera model: " + e.Message); }
        }
        try { c.CaptureInSdRam = folder == null; }
        catch (Exception e) { LogLine("error", "where to save photos: " + e.Message); }
        // CHG-070: a Canon told to save on its card only says nothing about the new photo (seen with an EOS 550D);
        // to the card and to this PC at once is what Event mode needs, and then the photo arrives like in the booth
        if (canon != null && canon.Camera != null && folder != null)
        {
            try { canon.Camera.SavePicturesToHostAndCamera(Path.GetTempPath()); }
            catch (Exception e) { LogLine("error", "save to card and PC: " + e.Message); }
        }
        LogLine("info", "camera connected: " + c.DeviceName);
    }

    static ICameraDevice Camera()
    {
        foreach (var c in Copy(manager.ConnectedDevices)) if (c != null && c.IsConnected) return c;
        return null;
    }

    /**
     * DEC-050: a camera setting the library has no name for (e.g. the AF-assist lamp of a Nikon), by its PTP code.
     * Reads it (description + value as hex); with a value, writes it first as one byte (UINT8 settings only).
     */
    static object Prop(int code, int? value)
    {
        if (code < 0xD000 || code > 0xDFFF) throw new Exception("only vendor settings 0xD000-0xDFFF");
        var m = NeedCamera() as BaseMTPCamera;
        if (m == null) throw new Exception("not a PTP camera");
        long written = -1;
        if (value.HasValue)
        {
            if (value.Value < 0 || value.Value > 255) throw new Exception("value 0-255");
            // like the aperture (DEC-043): a Nikon ignores setting changes while live view runs; it starts again with the next frame
            StopLive(m);
            Thread.Sleep(300);
            // straight to the device, so the camera's answer is known (SetProperty of the library keeps it to itself)
            var field = typeof(BaseMTPCamera).GetField("StillImageDevice", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Public);
            var dev = field == null ? null : field.GetValue(m);
            var write = dev == null ? null : dev.GetType().GetMethod("ExecuteWriteData", new[] { typeof(uint), typeof(byte[]), typeof(uint[]) });
            if (write == null) throw new Exception("cannot write to this camera");
            written = Convert.ToInt64(write.Invoke(dev, new object[] { 0x1016u, new[] { (byte)value.Value }, new uint[] { (uint)code } }));
            Thread.Sleep(200);
        }
        var desc = m.ExecuteReadDataEx(0x1014, (uint)code);
        var now = m.ExecuteReadDataEx(0x1015, (uint)code);
        Func<byte[], string> hex = b => b == null ? null : BitConverter.ToString(b.Take(64).ToArray());
        return new Dictionary<string, object> {
            { "desc", hex(desc.Data) }, { "descError", (long)desc.ErrorCode },
            { "value", hex(now.Data) }, { "valueError", (long)now.ErrorCode },
            { "written", written }
        };
    }

    static ICameraDevice NeedCamera()
    {
        var c = Camera();
        if (c == null) throw new Exception("no camera");
        return c;
    }

    // ------------------------------------------------------------------------------------------ requests

    static void ReadRequests()
    {
        var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        string line;
        while ((line = input.ReadLine()) != null)
        {
            Dictionary<string, object> req;
            try { req = json.Deserialize<Dictionary<string, object>>(line); }
            catch (Exception) { continue; }
            if (req == null) continue;
            // each on its own thread: a camera that hangs in one request must not silence the others
            new Thread(() => Answer(req)) { IsBackground = true, Name = "request" }.Start();
        }
        Quit();
    }

    /// <summary>Photobooth closed or died. Let go of the camera, but never hang around.</summary>
    static void Quit()
    {
        var t = new Thread(() =>
        {
            lock (transferLock) { } // the photo that is being received right now
            try { if (liveOn) NeedCamera().StopLiveView(); } catch (Exception) { }
        }) { IsBackground = true };
        t.Start();
        t.Join(5000);
        Process.GetCurrentProcess().Kill(); // Environment.Exit can wait forever for the camera libraries
    }

    static void Answer(Dictionary<string, object> req)
    {
        object id;
        req.TryGetValue("id", out id);
        ready.WaitOne();
        try { Send(new Dictionary<string, object> { { "id", id }, { "ok", true }, { "result", Run(req) } }); }
        catch (Exception e) { Send(new Dictionary<string, object> { { "id", id }, { "ok", false }, { "error", e.Message } }); }
    }

    static object Run(Dictionary<string, object> req)
    {
        switch (Text(req, "cmd"))
        {
            case "status": return Status();
            case "set": return Set(Text(req, "key"), Text(req, "value"));
            case "capture": return Capture(Text(req, "file"), Number(req, "timeoutMs", 20000));
            case "frame": return Frame();
            case "focus": return Focus(Fraction(req, "x"), Fraction(req, "y"));
            case "prop": return Prop(Number(req, "code", 0), req.ContainsKey("value") ? (int?)Number(req, "value", 0) : null);
            case "sim": if (sim != null) { sim.Do(Text(req, "do"), manager); return null; } break;
        }
        throw new Exception("unknown request");
    }

    static object Status()
    {
        var c = Camera();
        double transfer;
        lock (stateLock) transfer = transferSince == DateTime.MaxValue ? 0 : (DateTime.UtcNow - transferSince).TotalSeconds;
        var r = new Dictionary<string, object> { { "name", null }, { "transferSec", (int)transfer } };
        if (c == null)
        {
            r["otherProgram"] = OtherProgram();
            return r;
        }
        r["name"] = string.IsNullOrEmpty(c.DeviceName) ? "camera" : c.DeviceName;
        r["battery"] = c.Battery;
        RefreshExposure(c);
        var e = new Dictionary<string, object>();
        foreach (var key in new[] { "shutterspeed", "aperture", "iso", "whitebalance" })
        {
            var p = Property(c, key);
            if (p == null || string.IsNullOrEmpty(p.Value)) continue;
            var values = Copy(p.Values);
            // DEC-039: one the camera does not let us set now (its mode decides it) is still shown, not settable
            if (values.Count > 0 || !p.IsEnabled)
                e[key] = new Dictionary<string, object> { { "value", p.Value }, { "values", values }, { "enabled", p.IsEnabled && values.Count > 0 } };
        }
        r["exposure"] = e;
        try { if (c.Mode != null && !string.IsNullOrEmpty(c.Mode.Value)) r["mode"] = c.Mode.Value; } catch (Exception) { }
        var autoIso = Advanced(c, "Auto Iso");
        if (autoIso != null && !string.IsNullOrEmpty(autoIso.Value)) r["autoIso"] = autoIso.Value;
        if (!advancedLogged && c.AdvancedProperties != null && c.AdvancedProperties.Count > 0)
        {
            advancedLogged = true;
            try
            {
                LogLine("info", "advanced properties: " + string.Join("; ", c.AdvancedProperties.Select(a => a.Name + "=" + a.Value + " [" + string.Join("|", Copy(a.Values)) + "]")));
            }
            catch (Exception) { }
        }
        return r;
    }

    static PropertyValue<long> Advanced(ICameraDevice c, string name)
    {
        try { return c.AdvancedProperties == null ? null : c.AdvancedProperties.FirstOrDefault(a => a.Name == name); }
        catch (Exception) { return null; }
    }

    static bool advancedLogged;
    static DateTime refreshedAt = DateTime.MinValue;

    /// <summary>
    /// DEC-039: seen with a D7100 in M with live view on: the library says F cannot be set and has no shutter value.
    /// Its own (private) "read these again" steps put that right; run them when the camera's mode says they should be settable.
    /// </summary>
    static void RefreshExposure(ICameraDevice c, bool soon = false)
    {
        if ((DateTime.UtcNow - refreshedAt).TotalSeconds < (soon ? 1 : 10)) return;
        string mode;
        try { mode = c.Mode == null ? null : c.Mode.Value; } catch (Exception) { return; }
        if (string.IsNullOrEmpty(mode)) return;
        bool shutter = mode == "M" || mode == "S", aperture = mode == "M" || mode == "A";
        // DEC-043: also right after a shot: the value is there but the list of values is empty for a while
        bool wrong = (shutter && (c.ShutterSpeed == null || !c.ShutterSpeed.IsEnabled || string.IsNullOrEmpty(c.ShutterSpeed.Value) || Copy(c.ShutterSpeed.Values).Count == 0))
            || (aperture && (c.FNumber == null || !c.FNumber.IsEnabled || Copy(c.FNumber.Values).Count == 0));
        if (!wrong) return;
        refreshedAt = DateTime.UtcNow;
        lock (liveLock)
        {
            CallInside(c, "ReInitShutterSpeed");
            CallInside(c, "ReInitFNumber", true);
            CallInside(c, "Mode_ValueChanged", c.Mode, mode, c.Mode.NumericValue);
        }
        LogLine("info", "exposure settings read again (mode " + mode + ")");
    }

    static void CallInside(object o, string name, params object[] args)
    {
        for (var t = o.GetType(); t != null; t = t.BaseType)
        {
            var m = t.GetMethod(name, System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.DeclaredOnly);
            if (m == null) continue;
            try { m.Invoke(o, args); }
            catch (Exception e) { LogLine("error", name + ": " + (e.InnerException ?? e).Message); }
            return;
        }
    }

    /// <summary>Only one program at a time can hold a camera; name the one that is in the way.</summary>
    static string OtherProgram()
    {
        foreach (var p in Process.GetProcesses())
        {
            using (p)
            {
                string n = p.ProcessName;
                if (n == "CameraControl") return "digiCamControl";
                // CHG-065: "EOS Utility 3", "EOSUtilityLauncher", ...
                string k = n.Replace(" ", "").ToLowerInvariant();
                if (k.StartsWith("eosutility")) return "EOS Utility";
                if (k.StartsWith("eoswebcam")) return "EOS Webcam Utility";
                if (n.StartsWith("NX Tether", StringComparison.OrdinalIgnoreCase)) return "NX Tether";
            }
        }
        return null;
    }

    static PropertyValue<long> Property(ICameraDevice c, string key)
    {
        switch (key)
        {
            case "shutterspeed": return c.ShutterSpeed;
            case "aperture": return c.FNumber;
            case "iso": return c.IsoNumber;
            case "whitebalance": return c.WhiteBalance;
        }
        throw new Exception("unknown setting " + key);
    }

    static object Set(string key, string value)
    {
        var c = NeedCamera();
        var p = Property(c, key);
        if ((key == "shutterspeed" || key == "aperture") && (p == null || !p.IsEnabled || Copy(p.Values).Count == 0))
        {
            RefreshExposure(c, true);
            p = Property(c, key);
        }
        if (p == null || !p.IsEnabled) throw new Exception("the camera does not allow this now: " + key);
        var values = Copy(p.Values);
        if (!values.Contains(value)) throw new Exception(key + " \"" + value + "\" is not one of: " + string.Join(", ", values));
        var r = new Dictionary<string, object>();
        // DEC-043: seen on a D7100 (from the photos' EXIF): with "ISO sensitivity auto control" on, the camera shoots
        // at an ISO of its own whatever is set — an ISO chosen here means auto off
        if (key == "iso")
        {
            var auto = Advanced(c, "Auto Iso");
            string off = auto == null ? null : Copy(auto.Values).FirstOrDefault(v => v.Equals("Off", StringComparison.OrdinalIgnoreCase));
            if (auto != null && off != null && auto.Value != off)
            {
                auto.Value = off;
                r["autoIso"] = off;
                LogLine("info", "auto ISO switched off");
            }
        }
        // DEC-043: and the aperture does not change while live view runs; it starts again with the next frame.
        // (ISO with live view stopped was tried too: the D7100 still shot at the ISO set on its body.)
        if (key == "aperture") { StopLive(c); Thread.Sleep(300); }
        if (p.Value != value) p.Value = value; // sent to the camera on a thread of the library
        return r;
    }

    // ------------------------------------------------------------------------------------------ photos

    static object Capture(string file, int timeoutMs)
    {
        var c = NeedCamera();
        var mine = new Shot { File = file };
        if ((file == null) != (folder != null)) throw new Exception("photos go either to the folder or to the file of the request");
        if (file != null)
        {
            lock (stateLock)
            {
                if (shot != null) throw new Exception("another shot is not finished");
                shot = mine;
            }
        }
        try
        {
            Press(c);
            if (file == null) return null; // the photo arrives like one from the camera's own button
            if (!mine.Done.WaitOne(timeoutMs)) throw new Exception(mine.Error ?? "no photo from the camera within " + timeoutMs + " ms");
            if (mine.Error != null) throw new Exception(mine.Error);
            return null;
        }
        finally
        {
            lock (stateLock) if (shot == mine) shot = null;
        }
    }

    static void Press(ICameraDevice c)
    {
        var until = DateTime.UtcNow.AddMilliseconds(BusyRetryMs);
        bool triedWithoutLive = false;
        for (;;)
        {
            try
            {
                // DEC-041: focused on the face a moment ago → keep that focus
                if ((DateTime.UtcNow - focusedAt).TotalMilliseconds < FocusKeepsMs) c.CapturePhotoNoAf();
                else c.CapturePhoto();
                focusedAt = DateTime.MinValue;
                return;
            }
            catch (Exception e)
            {
                c.IsBusy = false;
                var d = e as DeviceException;
                bool busy = d != null && (d.ErrorCode == ErrorCodes.MTP_Device_Busy || d.ErrorCode == ErrorCodes.ERROR_BUSY);
                if (busy && DateTime.UtcNow < until) { Thread.Sleep(100); continue; }
                // some cameras refuse to shoot while live view runs; it starts again with the next frame.
                // CHG-065: a Canon set to RAW+JPEG says so with a plain error ("not supported in live view")
                if (liveOn && !triedWithoutLive)
                {
                    triedWithoutLive = true;
                    StopLive(c);
                    until = DateTime.UtcNow.AddMilliseconds(BusyRetryMs);
                    continue;
                }
                throw;
            }
        }
    }

    static bool IsJpeg(string name)
    {
        string x = Path.GetExtension(name ?? "").ToLowerInvariant();
        return x == ".jpg" || x == ".jpeg";
    }

    static void Receive(PhotoCapturedEventArgs e)
    {
        // one after another: the cable is the limit, and name order stays shooting order
        lock (transferLock)
        {
            string name = Path.GetFileName(e.FileName ?? "");
            Shot waiting;
            lock (stateLock)
            {
                transferSince = DateTime.UtcNow;
                waiting = shot;
            }
            string part = null;
            try
            {
                bool jpeg = IsJpeg(name);
                // a RAW next to the JPEG: it stays on the SD card and would only slow the cable down
                if (!jpeg && folder != null) { Emit("raw_skipped", "name", name); return; }
                string dir = folder ?? (waiting == null ? Path.GetTempPath() : Path.GetDirectoryName(waiting.File));
                Directory.CreateDirectory(dir);
                if (jpeg) Emit("receiving", "name", name);
                part = Path.Combine(dir, "camera-" + Guid.NewGuid().ToString("N") + ".part");
                Download(e, part);
                if (!jpeg)
                {
                    if (waiting != null) waiting.Error = "the camera sent " + name + "; set its image quality to JPEG";
                    Emit("raw_skipped", "name", name);
                    return;
                }
                if (folder != null) Emit("photo", "file", MoveIn(part, name));
                else if (waiting != null)
                {
                    if (File.Exists(waiting.File)) File.Delete(waiting.File);
                    File.Move(part, waiting.File);
                    Emit("photo", "file", waiting.File);
                }
                else Emit("photo", "file", null); // nobody asked for it, e.g. the button on the camera; thrown away below
                if (waiting != null)
                {
                    waiting.Error = null;
                    waiting.Done.Set();
                }
            }
            catch (Exception x)
            {
                if (waiting != null)
                {
                    waiting.Error = x.Message;
                    waiting.Done.Set();
                }
                Emit("photo_failed", "name", name, "error", x.Message);
            }
            finally
            {
                try { if (part != null && File.Exists(part)) File.Delete(part); } catch (Exception) { }
                try { e.CameraDevice.IsBusy = false; e.CameraDevice.ReleaseResurce(e.Handle); } catch (Exception) { }
                lock (stateLock) transferSince = DateTime.MaxValue;
            }
        }
    }

    static void Download(PhotoCapturedEventArgs e, string part)
    {
        for (int attempt = 1; ; attempt++)
        {
            string error = "the camera sent an empty file";
            try
            {
                e.CameraDevice.IsBusy = true;
                e.CameraDevice.TransferFile(e.Handle, part);
                // the Canon part of the library hides its errors, so look at the file itself
                if (Complete(part, IsJpeg(e.FileName))) return;
            }
            catch (Exception x) { error = x.Message; }
            try { if (File.Exists(part)) File.Delete(part); } catch (Exception) { }
            if (attempt == 3) throw new Exception(error);
            Thread.Sleep(300);
        }
    }

    /// <summary>A cut-off transfer must not reach a guest as a half grey picture.</summary>
    static bool Complete(string file, bool jpeg)
    {
        if (!File.Exists(file)) return false;
        using (var f = File.OpenRead(file))
        {
            if (f.Length < 4) return false;
            if (!jpeg) return true;
            if (f.ReadByte() != 0xFF || f.ReadByte() != 0xD8) return false;
            // the end mark; some cameras pad the file or add a preview after it, so look in the last part
            int n = (int)Math.Min(f.Length, 65536);
            f.Seek(-n, SeekOrigin.End);
            var tail = new byte[n];
            for (int got = 0; got < n;)
            {
                int r = f.Read(tail, got, n - got);
                if (r <= 0) return false;
                got += r;
            }
            for (int i = n - 2; i >= 0; i--) if (tail[i] == 0xFF && tail[i + 1] == 0xD9) return true;
            return false;
        }
    }

    /// <summary>Keeps the camera's name; a name used before gets a number, nothing is ever overwritten.</summary>
    static string MoveIn(string part, string name)
    {
        for (int i = 1; ; i++)
        {
            string to = Path.Combine(folder, i == 1 ? name : Path.GetFileNameWithoutExtension(name) + "_" + i + Path.GetExtension(name));
            if (File.Exists(to)) continue;
            try
            {
                File.Move(part, to);
                return to;
            }
            catch (IOException)
            {
                if (!File.Exists(to)) throw;
            }
        }
    }

    // ------------------------------------------------------------------------------------------ live view

    static bool Shooting()
    {
        lock (stateLock) return shot != null || transferSince != DateTime.MaxValue;
    }

    static object Frame()
    {
        var c = NeedCamera();
        lock (stateLock) frameAsked = DateTime.UtcNow;
        // Nikon tells about a new photo between two frames; asking for frames all the time would delay it
        if (!Shooting())
        {
            lock (liveLock)
            {
                if (!liveOn)
                {
                    if ((DateTime.UtcNow - liveTried).TotalSeconds < 2) throw new Exception("live view is starting");
                    liveTried = DateTime.UtcNow;
                    c.StartLiveView();
                    liveOn = true;
                }
                var d = c.GetLiveViewImage();
                if (d != null && d.ImageData != null && d.ImageData.Length > d.ImageDataPosition)
                {
                    lastFrame = d.ImageDataPosition == 0 ? d.ImageData : d.ImageData.Skip(d.ImageDataPosition).ToArray();
                    liveTried = DateTime.UtcNow;
                    if (d.ImageWidth > 0 && d.ImageHeight > 0) { lvWidth = d.ImageWidth; lvHeight = d.ImageHeight; }
                }
                // it was switched off at the camera or by a shot: start it again
                else if ((DateTime.UtcNow - liveTried).TotalSeconds > 3) liveOn = false;
            }
        }
        if (lastFrame == null) throw new Exception("no live view picture yet");
        return Convert.ToBase64String(lastFrame);
    }

    /// <summary>DEC-041: focus in live view, on the point given (parts 0..1 of the picture) or where the camera's area is</summary>
    static object Focus(double? x, double? y)
    {
        var c = NeedCamera();
        if (Shooting()) throw new Exception("a shot is on its way");
        var r = new Dictionary<string, object>();
        lock (liveLock)
        {
            if (!liveOn) throw new Exception("live view is off");
            if (x.HasValue && y.HasValue && lvWidth > 0)
            {
                int px = (int)Math.Round(x.Value * lvWidth), py = (int)Math.Round(y.Value * lvHeight);
                c.Focus(px, py);
                r["point"] = new[] { px, py };
            }
            c.AutoFocus();
        }
        focusedAt = DateTime.UtcNow;
        return r;
    }

    static void StopLive(ICameraDevice c)
    {
        lock (liveLock)
        {
            if (!liveOn) return;
            liveOn = false;
            lastFrame = null;
            try { c.StopLiveView(); }
            catch (Exception e) { LogLine("error", "stop live view: " + e.Message); }
        }
    }

    /// <summary>Live view heats the sensor and empties the battery; nobody looks at it → off.</summary>
    static void WatchLiveView()
    {
        for (;;)
        {
            Thread.Sleep(1000);
            var c = Camera();
            if (c == null) { lock (liveLock) { liveOn = false; lastFrame = null; } continue; }
            DateTime asked;
            lock (stateLock) asked = frameAsked;
            if (liveOn && !Shooting() && (DateTime.UtcNow - asked).TotalMilliseconds > LiveViewIdleMs) StopLive(c);
        }
    }

    // ------------------------------------------------------------------------------------------ small things

    /// <summary>The library changes its lists from other threads.</summary>
    static List<T> Copy<T>(IEnumerable<T> list)
    {
        for (int i = 0; list != null && i < 5; i++)
        {
            try { return list.ToList(); }
            catch (Exception) { Thread.Sleep(20); }
        }
        return new List<T>();
    }

    static string Text(Dictionary<string, object> d, string key)
    {
        object v;
        return d.TryGetValue(key, out v) ? v as string : null;
    }

    static double? Fraction(Dictionary<string, object> d, string key)
    {
        object v;
        if (!d.TryGetValue(key, out v) || v == null) return null;
        double f = Convert.ToDouble(v, System.Globalization.CultureInfo.InvariantCulture);
        return f >= 0 && f <= 1 ? f : (double?)null;
    }

    static int Number(Dictionary<string, object> d, string key, int otherwise)
    {
        object v;
        return d.TryGetValue(key, out v) && v is int ? (int)v : otherwise;
    }

    static void LogLine(string level, string message)
    {
        lock (logged)
        {
            DateTime last;
            // the library repeats itself, e.g. every few seconds without a camera
            if (logged.TryGetValue(message, out last) && (DateTime.UtcNow - last).TotalMinutes < 10) return;
            if (logged.Count > 500) logged.Clear();
            logged[message] = DateTime.UtcNow;
        }
        Emit("log", "level", level, "message", message);
    }

    static void Emit(string name, params string[] pairs)
    {
        var d = new Dictionary<string, object> { { "event", name } };
        for (int i = 0; i + 1 < pairs.Length; i += 2) d[pairs[i]] = pairs[i + 1];
        Send(d);
    }

    static void Send(object o)
    {
        byte[] b;
        lock (json) b = new UTF8Encoding(false).GetBytes(json.Serialize(o) + "\n");
        lock (outLock)
        {
            try { output.Write(b, 0, b.Length); output.Flush(); }
            catch (IOException) { } // Photobooth is gone; the end of stdin ends this program too
        }
    }
}

/// <summary>
/// A camera that exists only in software, for tests without hardware: environment variable PHOTOBOOTH_SIM_CAMERA = a JPEG.
/// It goes through the same library events and the same code above as a real one.
/// </summary>
class SimCamera : BaseCameraDevice
{
    readonly string photo;
    int number;
    bool live;
    int broken;
    bool hang, refuse, raw;

    public SimCamera(string photo)
    {
        this.photo = photo;
        DeviceName = "Simulated camera";
        SerialNumber = "SIM";
        Battery = 80;
        IsConnected = true;
        ShutterSpeed = Values("1/60", "1/125", "1/250");
        FNumber = Values("4.0", "5.6", "8.0");
        IsoNumber = Values("100", "200", "400");
        WhiteBalance = Values("Auto", "Flash");
    }

    static PropertyValue<long> Values(params string[] values)
    {
        var p = new PropertyValue<long> { IsEnabled = true };
        for (int i = 0; i < values.Length; i++) p.AddValues(values[i], i);
        p.ReloadValues();
        p.Value = values[0];
        return p;
    }

    public void Do(string what, CameraDeviceManager manager)
    {
        switch (what)
        {
            case "shutter": Shoot(); break;          // the button on the camera
            case "break2": broken = 2; break;        // the next two transfers are cut off
            case "break9": broken = 9; break;
            case "hang": hang = true; break;         // the next transfer never ends
            case "refuse": refuse = true; break;     // shooting fails while live view is on
            case "raw": raw = true; break;           // RAW + JPEG
            case "unplug": IsConnected = false; manager.DisconnectCamera(this); break;
            case "plug": IsConnected = true; manager.AddDevice(new DeviceDescriptor { CameraDevice = this }); break;
            case "crash": new Thread(() => { throw new Exception("sim crash"); }).Start(); break;
            default: throw new Exception("unknown: " + what);
        }
    }

    void Shoot()
    {
        number++;
        string name = "SIM_" + number.ToString("0000");
        if (raw) Tell(name + ".NEF");
        Tell(name + ".JPG");
    }

    void Tell(string name)
    {
        OnPhotoCapture(this, new PhotoCapturedEventArgs { CameraDevice = this, FileName = name, Handle = name });
    }

    public override bool Init(DeviceDescriptor d) { return true; }

    public override void CapturePhoto()
    {
        if (refuse && live) throw new DeviceException("not in live view", 0xA004);
        new Thread(() => { Thread.Sleep(150); Shoot(); }).Start();
    }

    public override void CapturePhotoNoAf() { CapturePhoto(); }

    public override void TransferFile(object o, string filename)
    {
        if (hang) Thread.Sleep(Timeout.Infinite);
        var b = File.ReadAllBytes(photo);
        if (broken > 0) { broken--; Array.Resize(ref b, b.Length / 2); }
        File.WriteAllBytes(filename, b);
    }

    public override void StartLiveView() { live = true; }
    public override void StopLiveView() { live = false; }

    public override LiveViewData GetLiveViewImage()
    {
        var d = new LiveViewData { IsLiveViewRunning = live };
        if (live)
        {
            // like Nikon: a header comes before the picture
            d.ImageDataPosition = 384;
            d.ImageData = new byte[384].Concat(File.ReadAllBytes(photo)).ToArray();
        }
        return d;
    }
}
