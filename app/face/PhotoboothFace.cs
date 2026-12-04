// Finds faces with the detector that is part of Windows 10/11, offline (DEC-030).
// stdin: width and height (int32 each), then width*height grey bytes. stdout: one line of JSON.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using Windows.Foundation;
using Windows.Graphics.Imaging;
using Windows.Media.FaceAnalysis;
using Windows.Storage.Streams;

static class PhotoboothFace
{
    static int Main()
    {
        try
        {
            var input = new BinaryReader(Console.OpenStandardInput());
            int w = input.ReadInt32(), h = input.ReadInt32();
            if (w < 1 || h < 1 || w > 4000 || h > 4000) throw new ArgumentException("size");
            var grey = input.ReadBytes(w * h);
            if (grey.Length != w * h) throw new EndOfStreamException();
            var faces = Find(grey, w, h);
            Console.Out.WriteLine("{\"ok\":true,\"faces\":[" + string.Join(",", faces.Select(f => "[" + f.FaceBox.X + "," + f.FaceBox.Y + "," + f.FaceBox.Width + "," + f.FaceBox.Height + "]")) + "]}");
            return 0;
        }
        catch (Exception e)
        {
            Console.Out.WriteLine("{\"ok\":false,\"error\":\"" + e.GetType().Name + " 0x" + e.HResult.ToString("X8") + "\"}");
            return 1;
        }
    }

    static IReadOnlyList<DetectedFace> Find(byte[] grey, int w, int h)
    {
        var buffer = new DataWriter();
        buffer.WriteBytes(grey);
        var detector = Wait(FaceDetector.CreateAsync());
        using (var bmp = SoftwareBitmap.CreateCopyFromBuffer(buffer.DetachBuffer(), BitmapPixelFormat.Gray8, w, h))
            return new List<DetectedFace>(Wait(detector.DetectFacesAsync(bmp)));
    }

    // "await" on these needs a file of the Windows SDK to compile
    static T Wait<T>(IAsyncOperation<T> op)
    {
        while (op.Status == AsyncStatus.Started) Thread.Sleep(2);
        return op.GetResults(); // throws what went wrong
    }
}
