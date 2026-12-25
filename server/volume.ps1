# Long-running helper: reads commands on stdin, prints "<volume 0-100> <muted 0|1>" after each one.
# Commands: get | set <n> | by <n> | mute
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int RegisterControlChangeNotify(IntPtr n);
  int UnregisterControlChangeNotify(IntPtr n);
  int GetChannelCount(out int c);
  int SetMasterVolumeLevel(float l, ref Guid ctx);
  int SetMasterVolumeLevelScalar(float l, ref Guid ctx);
  int GetMasterVolumeLevel(out float l);
  int GetMasterVolumeLevelScalar(out float l);
  int SetChannelVolumeLevel(uint ch, float l, ref Guid ctx);
  int SetChannelVolumeLevelScalar(uint ch, float l, ref Guid ctx);
  int GetChannelVolumeLevel(uint ch, out float l);
  int GetChannelVolumeLevelScalar(uint ch, out float l);
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool m, ref Guid ctx);
  int GetMute([MarshalAs(UnmanagedType.Bool)] out bool m);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  int Activate(ref Guid id, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  int EnumAudioEndpoints(int flow, int mask, IntPtr p);
  int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice d);
}
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumerator { }

public static class Vol {
  static Guid ctx = Guid.Empty;
  // Looked up every time, so switching speakers/headphones just works.
  static IAudioEndpointVolume Ep() {
    IMMDevice d;
    Marshal.ThrowExceptionForHR(((IMMDeviceEnumerator)new MMDeviceEnumerator()).GetDefaultAudioEndpoint(0, 1, out d));
    Guid id = typeof(IAudioEndpointVolume).GUID; object o;
    Marshal.ThrowExceptionForHR(d.Activate(ref id, 23, IntPtr.Zero, out o));
    return (IAudioEndpointVolume)o;
  }
  static int Level(IAudioEndpointVolume e) {
    float l; Marshal.ThrowExceptionForHR(e.GetMasterVolumeLevelScalar(out l));
    return (int)Math.Round(l * 100);
  }
  public static string Get() {
    IAudioEndpointVolume e = Ep(); bool m;
    Marshal.ThrowExceptionForHR(e.GetMute(out m));
    return Level(e) + " " + (m ? 1 : 0);
  }
  public static void Set(int v) {
    IAudioEndpointVolume e = Ep(); v = Math.Max(0, Math.Min(100, v));
    Marshal.ThrowExceptionForHR(e.SetMasterVolumeLevelScalar(v / 100f, ref ctx));
    if (v > 0) e.SetMute(false, ref ctx);
  }
  public static void By(int d) { Set(Level(Ep()) + d); }
  public static void Mute() {
    IAudioEndpointVolume e = Ep(); bool m;
    Marshal.ThrowExceptionForHR(e.GetMute(out m)); e.SetMute(!m, ref ctx);
  }
}
'@
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $cmd, $n = $line.Trim() -split ' '
    switch ($cmd) {
      'set'  { [Vol]::Set([int]$n) }
      'by'   { [Vol]::By([int]$n) }
      'mute' { [Vol]::Mute() }
    }
    [Console]::Out.WriteLine([Vol]::Get())
  } catch { [Console]::Out.WriteLine('error') }
}
