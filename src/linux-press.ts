// Run isolated system Python for the distro's GI bindings. No mouse events,
// screenshots or shell interpolation. Only the requested title goes over stdin.
export const linuxPress = String.raw`
import json, os, sys, time
os.environ.setdefault('DBUS_SESSION_BUS_ADDRESS', 'unix:path=/run/user/%d/bus' % os.getuid())
import gi
gi.require_version('Atspi', '2.0')
from gi.repository import Atspi as A

title = json.loads(sys.stdin.readline())
pair = title + ' Close tab ' + title

def children(node):
    for i in range(node.get_child_count()):
        child = node.get_child_at_index(i)
        if child:
            yield child

def tabs(node):
    if node.get_role() == A.Role.PUSH_BUTTON:
        attrs = node.get_attributes()
        if attrs.get('roledescription') == 'sortable' and 'h-pill' in attrs.get('class', '').split():
            label = node.get_name()
            if label == pair or label.endswith(' ' + pair):
                yield node
        return
    for child in children(node):
        yield from tabs(child)

# Chromium may initially expose just the frame. Request accessibility events
# for this process's lifetime to populate the tree without changing OS settings.
listener = A.EventListener.new(lambda *args: None)
listener.register('object:state-changed:focused')
listener.register('object:children-changed')
frames = []
for app in children(A.get_desktop(0)):
    try:
        if app.get_name() == 'orca-ide':
            with open('/proc/%d/comm' % app.get_process_id()) as process:
                if process.read().strip() == 'orca-ide':
                    frames.extend(f for f in children(app) if f.get_role() == A.Role.FRAME)
    except Exception:
        continue
# With multiple windows only the active frame is unambiguous. AT-SPI also
# supports pressing a control in the sole window while it is in the background.
if len(frames) > 1:
    frames = [f for f in frames if f.get_state_set().contains(A.StateType.ACTIVE)]
if len(frames) != 1:
    sys.exit(1)
frame = frames[0]
for attempt in range(4):
    matches = list(tabs(frame))
    if matches:
        break
    time.sleep(.12)
if len(matches) != 1 or not frame.get_state_set().contains(A.StateType.SHOWING):
    sys.exit(1)
node = matches[0]
print('ready', flush=True)
if sys.stdin.readline().strip() != 'press' or not node.get_name().endswith(pair):
    sys.exit(1)
for i in range(node.get_n_actions()):
    if node.get_action_name(i) == 'press':
        if node.do_action(i):
            print('pressed')
        break
`
