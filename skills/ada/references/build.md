# Build ADA with the decompiler

ADA is private, so cloning needs a GitHub account with access to `Kitsuri-Studios/ADA` and its submodules. Clone into a short path. On Windows a long path makes one build command exceed the system limit (see below).

```sh
git clone --recurse-submodules https://github.com/Kitsuri-Studios/ADA.git
cd ADA
python build.py --release --sleigh --shared --jobs 7
```

- `--sleigh` builds the decompiler and its processor files. Without it you only get disassembly.
- `--shared` builds `ada.dll` / `libada.so`, which Python needs.
- Expect about 10 minutes. It needs CMake, a C and C++ compiler and Python.

The results are in `build/`: `libada_disasm`, `ada_decomp_worker` (must stay beside it), and `ghidra_sleigh_home`, which `SLEIGHHOME` must point to. The README does not mention that variable.

`--list-architectures` shows what a build can decode. This one listed 35.

## Problems seen on Windows with MinGW

| Symptom | Cause and fix |
|---|---|
| Configure stops with `gen_api_exports libada:` and no reason | The command line is over Windows' 32,767 characters because the clone path is long. Clone somewhere short, such as `C:\src\ADA`. |
| `sleighc.exe` fails with `0xC0000139`, or `libada_disasm` exits 127 silently | Another `libstdc++-6.dll` is found first (Git Bash ships one). Put the compiler's `bin` first on `PATH`, when building and when running. |
| Every decompile says `decompiler worker crashed` | The worker's mimalloc clashes with MinGW's `libstdc++` DLL. Run `cmake -DADA_MIMALLOC=OFF build && cmake --build build`. |
| `language not available` | Set `SLEIGHHOME` to `build/ghidra_sleigh_home`. |
| `BUILD_JADX=ON` fails with `stripJadxComments` undefined | Broken at commit `7c946db`. Leave it off and use the separate `jadx` program for Android code. |

The short path fix follows from the error and was not itself tried; the other fixes were. A Linux or macOS build of ADA was not tested.

## Environment variables

| Variable | Use |
|---|---|
| `SLEIGHHOME` | Processor files. Required to decompile. |
| `ADA_DECOMP_WORKER` | Path of the worker, if it isn't beside the CLI. |
| `ADA_PROCESSORS` | Folder with the processor plugins, if they aren't beside the CLI (from the docs). |
| `ADA_SYMBOL_CACHE`, `_NT_SYMBOL_PATH` | Where PDBs are cached and searched. |
| `ADA_CLI`, `ADA_LIBRARY` | Where Python finds the CLI and the shared library. |

Downloading symbols needs a build with libcurl. Without it ADA prints `built without libcurl, only the symbol caches are read`.
