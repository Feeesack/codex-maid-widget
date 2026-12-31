using System;
using System.Runtime.InteropServices;
using System.Text;

// The launcher is the sole owner of a non-inheritable, anonymous job handle.
// Join before starting the CLI, so even a short-lived root cannot race job
// assignment. The kernel closes the last handle when the launcher exits or
// the widget terminates its ChildProcess, releasing all remaining job members.
internal static class QuotaLauncher {
    [StructLayout(LayoutKind.Sequential)]
    private struct Limits {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ActiveProcesses;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfo {
        public uint Size;
        public IntPtr Reserved, Desktop, Title;
        public uint X, Y, Width, Height, Columns, Rows, Fill, Flags;
        public ushort Show, ReservedSize;
        public IntPtr ReservedPtr, Stdin, Stdout, Stderr;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct Child {
        public IntPtr Process, Thread;
        public uint Pid, Tid;
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll")]
    private static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits limits, uint size);
    [DllImport("kernel32.dll")]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")]
    private static extern IntPtr GetStdHandle(int stream);
    [DllImport("kernel32.dll")]
    private static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern bool CreateProcess(string app, StringBuilder command, IntPtr processSecurity,
        IntPtr threadSecurity, bool inherit, uint flags, IntPtr environment, string cwd,
        ref StartupInfo info, out Child child);
    [DllImport("kernel32.dll")]
    private static extern uint WaitForSingleObject(IntPtr handle, uint timeout);
    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    private static int Main(string[] args) {
        if (args.Length != 2 || String.IsNullOrWhiteSpace(args[0]) || args[0].Contains("\"")) return 1;
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        Limits limits = new Limits();
        limits.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if (job == IntPtr.Zero ||
            !SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(limits)) ||
            !AssignProcessToJobObject(job, GetCurrentProcess())) {
            // Reserved for pre-launch failure only. Never pass a CLI status through.
            return 83;
        }
        // Inherit the original raw pipes (no text transcoding or proxy buffers).
        StartupInfo info = new StartupInfo();
        info.Size = (uint)Marshal.SizeOf(info);
        info.Flags = 0x100; // STARTF_USESTDHANDLES
        info.Stdin = GetStdHandle(-10);
        info.Stdout = GetStdHandle(-11);
        info.Stderr = GetStdHandle(-12);
        foreach (IntPtr stream in new[] { info.Stdin, info.Stdout, info.Stderr })
            if (!SetHandleInformation(stream, 1, 1)) return 83;
        var command = new StringBuilder("\"" + args[0] + "\" " + args[1]);
        Child child;
        if (!CreateProcess(null, command, IntPtr.Zero, IntPtr.Zero, true,
            0x08000000, IntPtr.Zero, null, ref info, out child)) return 83; // CREATE_NO_WINDOW
        CloseHandle(child.Thread);
        WaitForSingleObject(child.Process, UInt32.MaxValue);
        CloseHandle(child.Process);
        return 0;
    }
}
