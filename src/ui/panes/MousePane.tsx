import { createSignal, For, onCleanup, Show } from 'solid-js';
import { Pane } from '@/ui/components/Pane.tsx';
import { setMouseMode, updateMousePosition, setMouseButton, type MouseMode } from '@/shell/media.ts';
import { machineCaps } from '@/state/machine-caps.ts';

export function MousePane() {
  const [captured, setCaptured] = createSignal<MouseMode>(null);
  const [hint, setHint] = createSignal('');
  let activeMode: MouseMode = null;
  let pending: MouseMode = null;

  function onMouseMove(e: MouseEvent) {
    if (!activeMode) return;
    // Raw host deltas: which way up an interface counts its Y is machine
    // hardware, and each machine's `mice.motion` applies its own sign.
    updateMousePosition(e.movementX, e.movementY, activeMode);
  }

  function onMouseDown(e: MouseEvent) {
    if (!activeMode) return;
    e.preventDefault(); // Middle click belongs to the guest, including on Firefox.
    setMouseButton(e.button, true, activeMode);
  }

  function onContextMenu(e: MouseEvent) {
    e.preventDefault();
  }

  function onMouseUp(e: MouseEvent) {
    if (activeMode) setMouseButton(e.button, false, activeMode);
  }

  function activate(mode: MouseMode) {
    activeMode = mode;
    setCaptured(mode);
    setMouseMode(mode);
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('contextmenu', onContextMenu);
  }

  function deactivate() {
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mousedown', onMouseDown);
    document.removeEventListener('mouseup', onMouseUp);
    document.removeEventListener('contextmenu', onContextMenu);
    activeMode = null;
    setMouseMode(null);
    setCaptured(null);
  }

  function onPointerLockChange() {
    if (pending && document.pointerLockElement?.id === 'screen') {
      setHint('');
      activate(pending);
      pending = null;
    } else if (activeMode && !document.pointerLockElement) deactivate();
  }

  function onPointerLockError() {
    if (!pending) return;
    pending = null;
    setHint('Click again — browser needs a moment after ESC');
  }

  document.addEventListener('pointerlockchange', onPointerLockChange);
  document.addEventListener('pointerlockerror', onPointerLockError);
  onCleanup(() => {
    pending = null;
    document.removeEventListener('pointerlockerror', onPointerLockError);
    document.removeEventListener('pointerlockchange', onPointerLockChange);
    deactivate();
  });

  function capture(mode: MouseMode) {
    const canvas = document.getElementById('screen') as HTMLCanvasElement | null;
    if (!canvas || pending) return;
    if (!canvas.requestPointerLock) {
      setHint('This browser does not support mouse capture');
      return;
    }
    // Firefox can return void. Only intercept clicks once the browser
    // confirms the lock through pointerlockchange.
    pending = mode;
    canvas.requestPointerLock()?.catch(onPointerLockError);
  }

  return (
    <Pane id="mouse-panel" label="Mouse" visible={machineCaps().mouseTypes.length > 0}>
      <div class="mouse-pane">
        <Show
          when={captured()}
          fallback={<>
            <div class="mouse-controls">
              <For each={machineCaps().mouseTypes}>{(m) => (
                <button class="btn btn-sm mouse-capture-btn" onClick={() => capture(m.id)}>
                  {m.label}
                </button>
              )}</For>
            </div>
            <Show when={hint()}>
              <div class="mouse-hint">{hint()}</div>
            </Show>
          </>}
        >
          <div class="mouse-captured">
            {machineCaps().mouseTypes.find(m => m.id === captured())?.label ?? 'Mouse'} captured<br />
            press <b>ESC</b> to release
          </div>
        </Show>
      </div>
    </Pane>
  );
}
