"""Runs a command in a pseudo-terminal, replays a few keystrokes and saves what the terminal shows as HTML.

Usage: python tui-capture.py <out-dir> <cols> <rows> <script.json> -- <command...>
script.json: [{"at": seconds, "keys": "text with \\u001b escapes" (optional), "shot": "name" (optional)}, ...]
Needs `pyte` (pip install pyte). Each "shot" writes <out-dir>/<name>.html and <name>.txt.
"""
import html, json, os, pty, select, signal, struct, sys, termios, fcntl, time
import pyte

out, cols, rows, script_path = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
command = sys.argv[sys.argv.index("--") + 1 :]
steps = sorted(json.load(open(script_path)), key=lambda s: s["at"])
os.makedirs(out, exist_ok=True)

screen = pyte.Screen(cols, rows)
stream = pyte.ByteStream(screen)
pid, fd = pty.fork()
if pid == 0:
    os.execvp(command[0], command)
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))

PALETTE = {"black": "#1e1e2e", "red": "#f38ba8", "green": "#a6e3a1", "yellow": "#f9e2af", "blue": "#89b4fa",
           "magenta": "#f5c2e7", "cyan": "#94e2d5", "white": "#cdd6f4", "brightblack": "#6c7086",
           "brightred": "#f38ba8", "brightgreen": "#a6e3a1", "brightyellow": "#f9e2af", "brightblue": "#89b4fa",
           "brightmagenta": "#f5c2e7", "brightcyan": "#94e2d5", "brightwhite": "#ffffff"}
FG, BG = "#cdd6f4", "#11111b"

def color(value, default):
    if value == "default":
        return default
    if value in PALETTE:
        return PALETTE[value]
    if len(value) == 6:
        return "#" + value
    return default

def save(name):
    lines, text = [], []
    for y in range(rows):
        row = screen.buffer[y]
        spans, plain = [], []
        for x in range(cols):
            ch = row[x]
            fg, bg = color(ch.fg, FG), color(ch.bg, BG)
            if ch.reverse:
                fg, bg = bg, fg
            style = f"color:{fg};background:{bg};" + ("font-weight:700;" if ch.bold else "") + ("opacity:.6;" if getattr(ch, "italics", False) else "")
            spans.append(f'<span style="{style}">{html.escape(ch.data or " ")}</span>')
            plain.append(ch.data or " ")
        lines.append("".join(spans))
        text.append("".join(plain).rstrip())
    page = (f'<!doctype html><meta charset="utf-8"><body style="margin:0;background:{BG}">'
            f'<pre style="display:inline-block;margin:0;padding:16px;font:13px/1.25 Menlo,monospace;background:{BG}">' + "\n".join(lines) + "</pre>")
    open(os.path.join(out, name + ".html"), "w").write(page)
    open(os.path.join(out, name + ".txt"), "w").write("\n".join(text) + "\n")
    print("saved", name, flush=True)

start = time.time()
end = steps[-1]["at"] + 1 if steps else 30
while time.time() - start < end:
    ready, _, _ = select.select([fd], [], [], 0.1)
    if ready:
        try:
            data = os.read(fd, 65536)
        except OSError:
            data = b""
        if not data:
            break
        stream.feed(data)
    while steps and time.time() - start >= steps[0]["at"]:
        step = steps.pop(0)
        if "keys" in step:
            os.write(fd, step["keys"].encode())
        if "shot" in step:
            save(step["shot"])

for step in steps:  # the command ended early: take the remaining shots of its last screen
    if "shot" in step:
        save(step["shot"])
try:
    os.write(fd, b"\x03")
except OSError:
    pass
deadline = time.time() + 20
while time.time() < deadline:
    try:
        if os.waitpid(pid, os.WNOHANG)[0]:
            break
    except ChildProcessError:
        break
    try:
        if select.select([fd], [], [], 0.2)[0]:
            os.read(fd, 65536)
    except OSError:
        pass
# The pty child leads its own session: stop everything it started, even what outlived it.
try:
    os.killpg(pid, signal.SIGTERM)
except ProcessLookupError:
    pass
