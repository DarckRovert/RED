<#
.SYNOPSIS
    RED Android Build Automator v1.0
    Compiles the Next.js frontend, syncs Capacitor, and builds the Rust JNI motor.

.DESCRIPTION
    This script is the professional-grade entry point for building the RED mobile project
    for Android Studio. It handles environment validation, cross-compilation, and
    artifact distribution (jniLibs).
#>

param(
    [switch]$Release
)

$ErrorActionPreference = "Stop"
$RED_ROOT = Get-Location
$FRONTEND_PATH = "$RED_ROOT\client\app"
$BACKEND_PATH = "$RED_ROOT\red_mobile"
$ANDROID_PATH = "$FRONTEND_PATH\android"
$JNI_LIBS_ROOT = "$ANDROID_PATH\app\src\main\jniLibs"

# Fix PATH for Sandbox Environment
$env:PATH += ";$env:USERPROFILE\.cargo\bin"

# Fix JAVA_HOME — use Android Studio's bundled JBR
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:PATH += ";$env:JAVA_HOME\bin"

# --- Functions ---

function Write-Header {
    param([string]$Message)
    Write-Host "`n=== $Message ===" -ForegroundColor Cyan -BackgroundColor DarkBlue
}

function Check-Command {
    param([string]$Command, [string]$HelpUrl)
    if (-not (Get-Command $Command -ErrorAction SilentlyContinue)) {
        Write-Host "Error: '$Command' not found. Please install it: $HelpUrl" -ForegroundColor Red
        exit 1
    }
}

# --- Environment Validation ---

Write-Header "RED Android Build System - Initializing"

# Ensure JDK environment points to Android Studio's stable OpenJDK (jbr)
$AndroidStudioJbr = "C:\Program Files\Android\Android Studio\jbr"
if (Test-Path "$AndroidStudioJbr\bin\java.exe") {
    $env:JAVA_HOME = $AndroidStudioJbr
    $env:PATH = "$AndroidStudioJbr\bin;$env:PATH"
    Write-Host "JDK environment set to Android Studio JBR ($AndroidStudioJbr)" -ForegroundColor Gray
}

# Stop cached Gradle daemons using outdated JRE paths
if (Test-Path "$ANDROID_PATH\gradlew.bat") {
    Push-Location $ANDROID_PATH
    .\gradlew.bat --stop | Out-Null
    Pop-Location
}

Check-Command "node" "https://nodejs.org/"
Check-Command "npm" "https://nodejs.org/"
Check-Command "cargo" "https://rustup.rs/"
Check-Command "cargo-ndk" "Run 'cargo install cargo-ndk'"

# GUARD: Ensure no APKs are in public/ — they would be bundled into the APK, inflating it to 1+ GB.
$ApksInPublic = Get-ChildItem "$FRONTEND_PATH\public" -Filter "*.apk" -Recurse -ErrorAction SilentlyContinue
if ($ApksInPublic) {
    Write-Host "[FATAL] APK files found inside public/ - this would inflate the build by hundreds of MB!" -ForegroundColor Red
    $ApksInPublic | ForEach-Object { Write-Host "  -> $($_.FullName) ($([math]::Round($_.Length/1MB,1)) MB)" -ForegroundColor Red }
    Write-Host "  Remove them and retry. APKs should NOT be served as static web assets." -ForegroundColor Yellow
    exit 1
}

# --- Step 1: Pre-Build Hygiene & Frontend Build ---

Write-Header "Step 1: Pre-Build Hygiene & Frontend Build"
Set-Location $RED_ROOT
Write-Host "Running pre-flight hygiene check..." -ForegroundColor Gray
node "$RED_ROOT\scripts\pre_build_check.js"
if ($LASTEXITCODE -ne 0) {
    Write-Host "[FATAL] Pre-flight check failed. Aborting build." -ForegroundColor Red
    exit 1
}

Set-Location $FRONTEND_PATH
if (-not (Test-Path "$FRONTEND_PATH\node_modules")) {
    Write-Host "Installing dependencies..." -ForegroundColor Gray
    npm install --quiet --legacy-peer-deps
} else {
    Write-Host "Dependencies present in node_modules, proceeding with build..." -ForegroundColor Gray
}
Write-Host "Building web distribution (Next.js)..." -ForegroundColor Gray
npm run build:mobile

# --- Step 2: Capacitor Sync ---

Write-Header "Step 2: Synchronizing with Capacitor Android"
npx cap sync android

# --- Step 3: Rust Backend Build (JNI) --- ALWAYS recompile (cargo is incremental)

Write-Header "Step 3: Compiling Rust Core (aarch64-linux-android)"
Set-Location $BACKEND_PATH

$NDK_DIR = "$env:USERPROFILE\AppData\Local\Android\Sdk\ndk"
$NDK_VER = (Get-ChildItem $NDK_DIR -Directory | Sort-Object Name -Descending | Select-Object -First 1).Name
$NDK_BASE = "$NDK_DIR\$NDK_VER\toolchains\llvm\prebuilt\windows-x86_64"

# Pass NDK sysroot libs path so the linker finds libc++_static.a
$env:LIBRARY_PATH = "$NDK_BASE\sysroot\usr\lib\aarch64-linux-android"
$env:CXXFLAGS = "-stdlib=libc++"

Write-Host "Running cargo-ndk build (--release, static C++ STL)..." -ForegroundColor Gray
cargo ndk -t aarch64-linux-android -o "$JNI_LIBS_ROOT" build --release

if ($LASTEXITCODE -ne 0) {
    Write-Host "[FATAL] cargo ndk failed. Aborting build." -ForegroundColor Red
    exit 1
}

# --- Step 4: Verify and distribute artifacts ---
Write-Header "Step 4: Verifying & Distributing Binary Artifacts"

$DestDir = "$JNI_LIBS_ROOT\arm64-v8a"
$BuiltSo  = "$DestDir\libred_mobile.so"

if (-not (Test-Path $BuiltSo)) {
    Write-Host "[FATAL] libred_mobile.so not found in jniLibs after build." -ForegroundColor Red
    exit 1
}

# Safety net: copy libc++_shared.so in case static linking was incomplete
$LibCppShared = "$NDK_BASE\sysroot\usr\lib\aarch64-linux-android\libc++_shared.so"
if (Test-Path $LibCppShared) {
    Copy-Item -Path $LibCppShared -Destination "$DestDir\libc++_shared.so" -Force
    Write-Host "[OK] libc++_shared.so copied to jniLibs as safety net." -ForegroundColor Green
}

# Verify the .so no longer depends on dynamic libc++ (it should now be self-contained)
$ReadElf = "$NDK_BASE\bin\llvm-readelf.exe"
if (Test-Path $ReadElf) {
    $needed = & $ReadElf -d $BuiltSo | Select-String "NEEDED"
    Write-Host "`n[INFO] libred_mobile.so runtime dependencies:" -ForegroundColor Cyan
    $needed | ForEach-Object { Write-Host "  $_" -ForegroundColor Gray }
}

Write-Host "`n[OK] Rust motor injected into Android project." -ForegroundColor Green

# --- Step 5: Compile Production / Debug APK ---

if ($Release) {
    Write-Header "Step 5: Compiling Certified Production Release (assembleStandardRelease & bundleStandardRelease)"
    Set-Location $ANDROID_PATH
    if (Test-Path "gradlew.bat") {
        Write-Host "Running Gradle production release build..." -ForegroundColor Gray
        cmd.exe /c "gradlew.bat assembleStandardRelease bundleStandardRelease"
        
        $ApkPath = "$ANDROID_PATH\app\build\outputs\apk\standard\release\app-standard-release.apk"
        if (-not (Test-Path $ApkPath)) { $ApkPath = "$ANDROID_PATH\app\build\outputs\apk\release\app-release.apk" }
        if (Test-Path $ApkPath) {
            Write-Host "`n[OK] Production Release APK & AAB successfully built!" -ForegroundColor Green
            Write-Host "Path: $ApkPath" -ForegroundColor Cyan
            
            Set-Location $RED_ROOT
            node "$RED_ROOT\scripts\sync_release_apk.js"
        } else {
            Write-Host "`n[!] Warning: Gradle completed but release APK was not found at $ApkPath" -ForegroundColor Yellow
            exit 1
        }
    } else {
        Write-Host "Error: gradlew.bat not found in $ANDROID_PATH" -ForegroundColor Red
        exit 1
    }
} else {
    Write-Header "Step 5: Compiling Development Debug APK (assembleDebug)"
    Set-Location $ANDROID_PATH
    if (Test-Path "gradlew.bat") {
        Write-Host "Running Gradle debug build..." -ForegroundColor Gray
        cmd.exe /c "gradlew.bat assembleDebug"
        
        $ApkPath = "$ANDROID_PATH\app\build\outputs\apk\standard\debug\app-standard-debug.apk"
        if (Test-Path $ApkPath) {
            Write-Host "`n[OK] Debug APK successfully built!" -ForegroundColor Green
            Write-Host "Path: $ApkPath" -ForegroundColor Cyan
            # Debug builds do NOT overwrite production release assets
        } else {
            Write-Host "`n[!] Warning: Gradle completed but APK was not found at expected path." -ForegroundColor Yellow
            exit 1
        }
    } else {
        Write-Host "Error: gradlew.bat not found in $ANDROID_PATH" -ForegroundColor Red
        exit 1
    }
}

# --- Step 6: Auto-install to connected device ---

Write-Header "Step 6: Auto-Install to Connected Android Devices"
Set-Location $RED_ROOT

$AdbPath = "$env:USERPROFILE\AppData\Local\Android\Sdk\platform-tools\adb.exe"
if (Test-Path $AdbPath) {
    $devices = & $AdbPath devices | Select-String "\tdevice$"
    if ($devices.Count -gt 0) {
        foreach ($devLine in $devices) {
            $deviceId = ($devLine.Line -split "\t")[0].Trim()
            $model = (& $AdbPath -s $deviceId shell getprop ro.product.model).Trim()
            $manuf = (& $AdbPath -s $deviceId shell getprop ro.product.manufacturer).Trim()
            Write-Host "`nDetected device: $deviceId ($manuf $model) - installing APK..." -ForegroundColor Cyan
            & $AdbPath -s $deviceId install -r $ApkPath
            if ($LASTEXITCODE -eq 0) {
                Write-Host "[OK] APK successfully installed on $deviceId ($manuf $model)" -ForegroundColor Green
                Write-Host "Restarting RED to apply updated assets and native binaries..." -ForegroundColor Cyan
                & $AdbPath -s $deviceId shell am force-stop f.red.app
                Start-Sleep -Milliseconds 500
                & $AdbPath -s $deviceId shell am start -n f.red.app/.MainActivity
                
                Write-Host "Verifying startup and native library via logcat (3s)..." -ForegroundColor Gray
                $logSample = & $AdbPath -s $deviceId logcat -d -s RedNodePlugin:E RedNodePlugin:I Capacitor:E -T 20 2>&1
                if ($logSample) {
                    $logSample | ForEach-Object { Write-Host "  [$deviceId] $_" -ForegroundColor Gray }
                }
            } else {
                Write-Host "[!] adb install failed for $deviceId." -ForegroundColor Yellow
            }
        }
    } else {
        Write-Host "[INFO] No device connected via USB. APK ready at: $ApkPath" -ForegroundColor Yellow
    }
} else {
    Write-Host "[INFO] adb not found. APK ready at: $ApkPath" -ForegroundColor Yellow
}

# --- Finish ---

Set-Location $RED_ROOT
Write-Header "BUILD COMPLETE - RED is ready"
Write-Host "APK: $ApkPath" -ForegroundColor Green
Write-Host ""
