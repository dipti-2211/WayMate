#!/usr/bin/env python3
"""Check the existing Waymate connection, then update the installed Android app in place."""
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parent
PACKAGE = "com.sheshield.app"
ORIGIN = r"https://[a-z0-9-]+\.trycloudflare\.com"
ENV = ROOT / "api/.env"
PROPS = ROOT / "android/local.properties"


def adb(*args, binary=False):
    return subprocess.check_output(["adb", *args], text=not binary)


def setting(path, key):
    if not path.exists():
        return ""
    lines = path.read_text().splitlines()
    return next((s.split("=", 1)[1].strip().rstrip("/") for s in reversed(lines)
                 if s.startswith(key + "=")), "")


def installed_origin(apk):
    # Filter on device so the session token, contacts and enrollment code stay there.
    query = rf"""run-as {PACKAGE} sed -n '/name="backend_url"/{{
        s|^ *<string name="backend_url">\(https://[a-z0-9./-]*\)</string> *$|URL=\1|p
        t
        s|.*|INVALID|p
    }}' shared_prefs/sheshield_prefs.xml"""
    output = adb("shell", query).strip()
    if output:
        if not output.startswith("URL=") or not re.fullmatch(ORIGIN, output[4:].rstrip("/")):
            raise ValueError("Check the saved HTTPS address in Waymate → Settings → Service connection.")
        return output[4:].rstrip("/")
    # Older installs may use only the build default. Read the APK, never app data.
    with zipfile.ZipFile(io.BytesIO(adb("exec-out", "cat", apk, binary=True))) as package:
        urls = {url.decode() for name in package.namelist() if re.fullmatch(r"classes\d*\.dex", name)
                for url in re.findall(ORIGIN.encode() + rb"(?=/?\x00)", package.read(name))}
    if not urls:
        # The older build used a local-only default. Do not use it for phone requests.
        configured = setting(ENV, "PUBLIC_BASE_URL")
        if re.fullmatch(ORIGIN, configured):
            return configured
        raise ValueError("No public API address found. Check Settings → Demo connection on older builds. "
                         "Restore the working PUBLIC_BASE_URL in api/.env before updating.")
    if len(urls) != 1:
        raise ValueError("Several build addresses found. Check the phone’s service connection.")
    return urls.pop()


class DirectOnly(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def check_service(url):
    if not re.fullmatch(ORIGIN, url):
        raise ValueError("The saved address is not an HTTPS trycloudflare origin.")
    client = urllib.request.build_opener(DirectOnly)
    for route in ("/health", "/ready"):
        with client.open(url + route, timeout=15) as response:
            data = json.load(response)
        if not isinstance(data, dict) or data.get("status") != "ok":
            raise ValueError(f"Waymate did not pass {route}.")
    if data.get("routing") is not True:
        raise ValueError("Walking routes are disabled on the server. Check ORS_API_KEY there.")
    print("API reachable. Routing is configured. No alerts requested.")


def main():
    os.chdir(ROOT)
    os.environ.setdefault("ANDROID_HOME", str(Path.home() / "Library/Android/sdk"))
    os.environ["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + os.environ["ANDROID_HOME"] + "/platform-tools:" + os.environ["PATH"]
    jdk = "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home"
    if Path(jdk).is_dir():
        os.environ.setdefault("JAVA_HOME", jdk)
    # Pin the installation to the original USB device, even if it disconnects during the build.
    serial = adb("-d", "get-serialno").strip()
    if not serial or serial == "unknown":
        raise ValueError("No authorized USB phone. Unlock the phone and enable USB debugging.")
    os.environ["ANDROID_SERIAL"] = serial
    if adb("get-state").strip() != "device":
        raise ValueError("Connect one unlocked USB phone and allow debugging.")
    paths = adb("shell", "pm", "path", PACKAGE).splitlines()
    apk = next((p[8:] for p in paths if p.startswith("package:") and p.endswith("/base.apk")), None)
    if not apk:
        raise ValueError("Waymate is not installed on this phone.")
    url = installed_origin(apk)
    print("Public service to verify:", url)
    for path, key in ((ENV, "PUBLIC_BASE_URL"), (PROPS, "BACKEND_BASE_URL")):
        if setting(path, key) not in ("", url):
            raise ValueError(f"{path.name} and the phone use different addresses. Saved settings left intact.")
    check_service(url)
    if "--check" in sys.argv:
        return
    if "TripTrackingService" in adb("shell", "dumpsys", "activity", "services", PACKAGE):
        raise ValueError("Journey monitoring is running. Leave the app as it is until the journey ends.")
    if not setting(ENV, "PUBLIC_BASE_URL"):
        # Keep existing secrets in place and out of the Gradle command line.
        with ENV.open("a") as out:
            os.fchmod(out.fileno(), 0o600)
            out.write("\nPUBLIC_BASE_URL=" + url + "\n")
    subprocess.run(["./gradlew", ":app:testDebugUnitTest", ":app:assembleDebug"], check=True, cwd=ROOT/"android")
    build = ROOT / "android/app/build/outputs/apk/debug/app-debug.apk"
    check_service(url)
    if installed_origin(apk) != url or setting(ENV, "PUBLIC_BASE_URL") != url:
        raise ValueError("Connection changed during the build. Installation skipped.")
    if "TripTrackingService" in adb("shell", "dumpsys", "activity", "services", PACKAGE):
        raise ValueError("Tracking started during the build. Installation skipped.")
    # Android refuses a different signing key. Never uninstall or clear storage to work around it.
    subprocess.run(["adb", "install", "-r", str(build)], check=True)
    launch = adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.ui.MainActivity")
    if "Status: ok" not in launch:
        raise ValueError("Installed, but could not confirm launch. Open Waymate from your phone.")
    print("In Settings → Service connection, check the live walking route before using Live journeys.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        sys.exit(f"Waymate stopped. {error}")
