"""Exercise the installed app through X11 and real StatusNotifierItem events."""
import contextlib
import datetime
import http.client
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

import dbus

HOME = Path.home()
if (os.environ.get('CODEX_MAID_X11_TEST_HOME') != str(HOME)
        or not HOME.name.startswith('codex-maid-linux.') or HOME.resolve() != HOME
        or os.geteuid() == 0 or HOME.stat().st_uid != os.geteuid()
        or HOME.stat().st_mode & 0o077 or Path(os.environ['TMPDIR']) != HOME / 'tmp'):
    raise SystemExit('Run check.sh with a disposable user profile and private display')
APP = '/usr/bin/codex-maid-widget'
DESKTOP = '/usr/share/applications/io.github.feeesack.CodexMaidWidget.desktop'
MAID = HOME / '挂件 profile'
CODEX = HOME / '模拟 Codex'
CONTROL = MAID / 'control.json'
CLI = HOME / '本地 CLI' / 'codex'
WAIT = 240
BUS = dbus.SessionBus()


def wait_for(description, probe, seconds=WAIT):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            result = probe()
            if result:
                return result
        except (FileNotFoundError, ConnectionError, json.JSONDecodeError, dbus.DBusException):
            pass
        time.sleep(0.2)
    raise AssertionError('Timed out waiting for ' + description)


def status():
    # Only the temporary server that this test launched. No token is logged.
    record = json.loads(CONTROL.read_text())
    conn = http.client.HTTPConnection('127.0.0.1', record['port'], timeout=10)
    try:
        conn.request('GET', '/status', headers={'Authorization': 'Bearer ' + record['token']})
        response = conn.getresponse()
        assert response.status == 200
        return json.loads(response.read())
    finally:
        conn.close()


def xdo(*args, optional=False):
    cmd = ['xdotool', *map(str, args)]
    return subprocess.run(cmd, text=True, stdout=subprocess.PIPE, check=not optional,
                          stderr=subprocess.DEVNULL if optional else None, timeout=30).stdout.strip()


def window(title):
    return xdo('search', '--onlyvisible', '--name', '^' + title + '$', optional=True).splitlines()


def wait_for_restored_widget(app, wid):
    # Openbox can still be reparenting the X11 frame when Electron first
    # reports visibility. Require a stable view of the original window.
    stable = 0
    last = {}

    def restored():
        nonlocal stable
        assert app.poll() is None, 'Original process exited during restore'
        assert json.loads(CONTROL.read_text())['pid'] == app.pid, 'Control owner changed'
        visible = status()['visible']
        ids = window('Codex 女仆')
        last.update(visible=visible, count=len(ids), original=wid in ids)
        stable = stable + 1 if visible and ids == [wid] else 0
        return stable >= 3

    try:
        wait_for('single instance restore', restored, 40)
    except AssertionError:
        print('Last observed restore state', last)
        raise


def geometry(wid):
    raw = xdo('getwindowgeometry', '--shell', wid)
    props = dict(line.split('=', 1) for line in raw.splitlines())
    return tuple(int(props[key]) for key in ('X', 'Y', 'WIDTH', 'HEIGHT'))


def pointer_window():
    values = dict(row.split('=', 1) for row in xdo('getmouselocation', '--shell').splitlines())
    return int(values['WINDOW'])


def painted_demo(filename, minimum_bytes):
    # The window manager can map the frame before Chromium paints the PNG.
    # On this empty 1280x800 display a solid frame is under 6 KiB. Use
    # a conservative lower bound only to wait for a nonblank screenshot.
    destination = HOME / filename

    def capture():
        subprocess.run(['scrot', '-o', str(destination)], check=True, timeout=30)
        return destination.stat().st_size > minimum_bytes

    wait_for('painted ' + filename, capture)


def menu():
    name, path = json.loads((HOME / 'tray.json').read_text())
    item = BUS.get_object(name, path)
    props = dbus.Interface(item, 'org.freedesktop.DBus.Properties')
    target = props.Get('org.kde.StatusNotifierItem', 'Menu')
    proxy = dbus.Interface(BUS.get_object(name, target), 'com.canonical.dbusmenu')
    _, layout = proxy.GetLayout(0, 1, ['label'])
    entries = {str(row[1]['label']).replace('_', ''): row[0] for row in layout[2] if 'label' in row[1]}
    if '退出' in entries:
        return proxy, entries


def tray_click(label):
    proxy, entries = wait_for('tray menu', menu)
    proxy.Event(entries[label], 'clicked', dbus.Int32(0, variant_level=1), dbus.UInt32(0))


@contextlib.contextmanager
def launch(*args):
    assert not CONTROL.exists()
    app = subprocess.Popen([APP, *args], cwd=HOME)
    started = time.monotonic()
    try:
        def running():
            assert app.poll() is None, 'Application stopped during startup'
            return CONTROL.exists() and status()['visible']
        wait_for('visible application', running)
        assert json.loads(CONTROL.read_text())['pid'] == app.pid
        assert CONTROL.stat().st_mode & 0o777 == 0o600
        print('READY', args, round(time.monotonic() - started, 2), 's')
        yield app
        assert app.wait(timeout=45) == 0
        assert not CONTROL.exists(), 'Stale control record'
    finally:
        if app.poll() is None:
            app.terminate()
            app.wait(timeout=30)


def saved_settings():
    return json.loads((MAID / 'settings.json').read_text())


def drag_from_corner(wid):
    xdo('mousemove', 1175, 731, 'sleep', 1, 'mousedown', 1, 'sleep', 2,
        'mousemove', 900, 620, 'sleep', 1, 'mousemove', 605, 532, 'sleep', 2, 'mouseup', 1)

    def moved():
        saved = saved_settings().get('position')
        current = geometry(wid)
        if saved and current[2:] == (228, 288) and current[:2] == (saved['x'], saved['y']):
            if abs(current[0] - 482) <= 2 and abs(current[1] - 313) <= 2:
                return current

    result = wait_for('drag and matching persisted position', moved, 45)
    print('PASS drag, fixed size, persisted position', result)
    return result


def bubble_and_click_through(background):
    # At the default widget scale the two footer arrows are 22 px apart.
    # Enter the character before each click to reveal the auto-hiding bubble.
    for x, mode in [(1176, 'conversation'), (1155, 'quota')]:
        xdo('mousemove', 400, 200, 'sleep', .5, 'mousemove', 1175, 731, 'sleep', 2,
            'mousemove', x, 643, 'sleep', .3, 'click', 1)
        wait_for('bubble page ' + mode, lambda: saved_settings()['mode'] == mode, 30)
        print('PASS bubble arrow click, persisted page', mode)
    assert not (HOME / 'methods').exists()
    xdo('mousemove', 1175, 731)
    through = '鼠标穿透 · Ctrl+Alt+Shift+M'
    tray_click(through)
    wait_for('click-through on', lambda: saved_settings()['clickThrough'] and pointer_window() == background, 40)
    xdo('mousemove', 400, 200)
    tray_click(through)
    wait_for('click-through off without hover', lambda: not saved_settings()['clickThrough'], 40)
    xdo('mousemove', 1175, 731)
    wait_for('character input after tray toggle', lambda: pointer_window() != background, 40)
    print('PASS tray enabled full click-through and restored input without hovering the widget')


def check_demo():
    with launch('--demo') as app:
        snapshot = status()
        assert snapshot['demo'] and snapshot['status'] == 'demo'
        assert snapshot['buckets'][0]['primary']['remainingPercent'] == 82
        assert not snapshot['stayInCodexWindow'] and not snapshot['followSupported']
        assert not snapshot['windowContainment']['supported']
        assert not (HOME / 'methods').exists()
        wid = wait_for('widget', lambda: window('Codex 女仆'))[0]
        wait_for('bottom right placement', lambda: geometry(wid) == (1052, 512, 228, 288))
        wm_class = subprocess.check_output(['xprop', '-id', wid, 'WM_CLASS'], text=True)
        assert '"' + Path(DESKTOP).stem + '"' in wm_class, wm_class
        assert os.environ['XDG_SESSION_TYPE'] == 'x11' and 'WAYLAND_DISPLAY' not in os.environ
        pid = subprocess.check_output(['xprop', '-id', wid, '_NET_WM_PID'], text=True)
        assert int(pid.split('=')[-1]) == app.pid, pid
        print('PASS X11 Electron window, app version', snapshot['version'], wm_class.strip())
        _, entries = wait_for('StatusNotifier registration', menu)
        assert '仅在 Codex 窗口内显示' not in entries
        print('PASS demo, standalone, tray registration, initial geometry', geometry(wid))
        painted_demo('demo-initial.png', 14000)
        xdo('mousemove', 400, 200)
        background = pointer_window()
        xdo('mousemove', 1175, 731)
        wait_for('character input', lambda: pointer_window() != background)
        xdo('mousemove', 1054, 516)
        wait_for('transparent region', lambda: pointer_window() == background, 40)
        xdo('mousemove', 1175, 731)
        wait_for('recovered character input', lambda: pointer_window() != background, 40)
        print('PASS native transparent region and pointer recovery')
        bubble_and_click_through(background)
        xdo('mousemove', 400, 200, 'sleep', .5, 'mousemove', 1175, 731, 'sleep', 1, 'click', 3)
        settings = wait_for('settings after cursor re-entry', lambda: window('Codex 女仆 · 设置'))[0]
        painted_demo('demo-settings.png', 85000)
        xdo('windowactivate', '--sync', settings, 'key', 'alt+F4')
        wait_for('settings close', lambda: not window('Codex 女仆 · 设置'))
        print('PASS pointer leave, return, right click and settings')
        drag_from_corner(wid)
        xdo('mousemove', 20, 20)
        time.sleep(1)
        painted_demo('demo-widget.png', 14000)
        tray_click('隐藏挂件')
        wait_for('tray hide', lambda: not status()['visible'] and not window('Codex 女仆'))
        subprocess.run(['gio', 'launch', DESKTOP], cwd=HOME, timeout=60, check=True)
        wait_for_restored_widget(app, wid)
        tray_click('重置位置')
        wait_for('tray reset', lambda: geometry(wid) == (1052, 512, 228, 288))
        print('PASS tray hide, .desktop launch restore, single instance, reset')
        remembered = drag_from_corner(wid)
        tray_click('退出')
    print('PASS normal tray quit and control cleanup')
    return remembered


def check_cli(remembered):
    stamp = datetime.datetime.now(datetime.timezone.utc).isoformat()
    events = [{'type': 'task_started', 'turn_id': 'fixture'},
              {'type': 'token_count', 'info': {'total_token_usage': {'total_tokens': 456}}},
              {'type': 'task_complete', 'turn_id': 'fixture'}]
    logs = CODEX / 'sessions' / '模拟 space'
    logs.mkdir(parents=True)
    (logs / 'sample.jsonl').write_text(''.join(json.dumps({
        'type': 'event_msg', 'payload': event, 'timestamp': stamp}) + '\n' for event in events))
    # No external forecast in the non-demo exercise.
    settings_file = MAID / 'settings.json'
    settings = json.loads(settings_file.read_text())
    settings.update(bubbleHiddenPages=['resetForecast'], refreshSeconds=600, stayInCodexWindow=True,
                    clickThrough=True)
    settings_file.write_text(json.dumps(settings))
    with launch('--settings'):
        wait_for('synthetic quota', lambda: status()['status'] == 'live')
        data = status()
        assert not data['demo'] and not data['stayInCodexWindow']
        assert data['buckets'][0]['primary']['remainingPercent'] == 63
        assert data['today']['tokens'] == data['lastTurn']['tokens'] == 456
        assert 'synthetic-id' not in json.dumps(data)
        methods = (HOME / 'methods').read_text().splitlines()
        assert methods == ['initialize', 'initialized', 'account/read', 'account/rateLimits/read'], methods
        assert not (CODEX / 'auth.json').exists()
        print('PASS synthetic app-server, spaced Unicode paths, 63% quota, 456 local tokens')
        wid = wait_for('restored widget', lambda: window('Codex 女仆'))[0]
        wait_for('dragged position after quit and relaunch', lambda: geometry(wid) == remembered, 40)
        print('PASS cold relaunch retained the user-dragged position', remembered)
        assert json.loads(settings_file.read_text())['stayInCodexWindow'] is True
        sid = wait_for('tray-independent settings', lambda: window('Codex 女仆 · 设置'))[0]
        xdo('mousemove', 20, 20, 'windowactivate', '--sync', sid, 'key', '--clearmodifiers', 'ctrl+alt+shift+m')
        wait_for('shortcut disabled click-through without tray', lambda: not saved_settings()['clickThrough'], 40)
        print('PASS Ctrl+Alt+Shift+M restored interaction without a tray or pointer hover')
        xdo('windowactivate', '--sync', sid, 'key', 'ctrl+q')
    print('PASS saved placement, unsupported containment guard, settings quit without tray')


def main():
    CLI.parent.mkdir()
    shutil.copyfile('mock-codex.py', CLI)
    CLI.chmod(0o700)
    CODEX.mkdir()
    os.environ.update(CODEX_HOME=str(CODEX), CODEX_MAID_HOME=str(MAID),
                      CODEX_MAID_CODEX_PATH=str(CLI))
    watcher = subprocess.Popen([sys.executable, 'tray-host.py'])
    try:
        wait_for('test tray host', (HOME / 'watcher-ready').exists)
        remembered = check_demo()
    finally:
        watcher.terminate()
        watcher.wait(timeout=10)
    check_cli(remembered)


if __name__ == '__main__':
    main()
