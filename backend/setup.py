"""Create the project environment and install tested package versions."""
from pathlib import Path
import os
import subprocess
import shutil
import sys
import venv


def main():
    if sys.version_info < (3, 12):
        sys.exit("Use Python 3.12 or newer for this dependency set.")
    backend = Path(__file__).resolve().parent
    env = backend / "venv"
    python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not python.exists():
        venv.create(env, with_pip=True)
    for args in (["install", "--upgrade", "pip"],
                 ["install", "-r", str(backend / "requirements.txt")], ["check"]):
        subprocess.run([str(python), "-m", "pip", *args], check=True)
    npm = shutil.which("npm.cmd" if os.name=="nt" else "npm")
    if npm:
        for args in (["ci","--ignore-scripts"],["run","build"]):
            subprocess.run([npm,*args],cwd=backend.parent,check=True)
    else:
        print("Install Node.js 22.12+ and run npm ci then npm run build for Study and Compare.")
    print(f'Run "{python}" "{backend / "app.py"}"')


if __name__ == "__main__":
    main()

