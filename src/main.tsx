/**
 * ZX84 - 8-bit Computer Emulator
 * Entry point: render Solid app.
 */

import { render } from 'solid-js/web';
import { currentModel, isKnownModel, setCurrentModel, setOfflineModels } from '@/state/machine-state.ts';
import { App } from '@/app.tsx';
import { saveRefreshState } from '@/shell/lifecycle.ts';
import '@/styles.css';

const root = document.getElementById('app')!;
// A saved online machine can be absent from a smaller offline selection.
// Choose an installed model before Solid asks for the first lazy keyboard.
async function readOfflineModels(startup = false) {
  if (navigator.onLine || !navigator.serviceWorker?.controller) {
    setOfflineModels(null);
    return;
  }
  try {
    const { installedCopy } = await import('@/shell/offline.ts');
    const models = (await installedCopy())?.models?.filter(isKnownModel);
    if (!models?.length || navigator.onLine) return;
    setOfflineModels(new Set(models));
    if (startup && !models.includes(currentModel())) setCurrentModel(models[0]);
  } catch {
    // Site storage may have been cleared. Leave normal startup available.
  }
}

window.addEventListener('online', () => void readOfflineModels());
window.addEventListener('offline', () => void readOfflineModels());
const start = () => render(() => <App />, root);
if (navigator.onLine) start();
else void readOfflineModels(true).then(start);

// Persist machine state before the page unloads so a manual refresh resumes
// where it left off (Vite HMR is disabled — see vite.config.ts).
window.addEventListener('beforeunload', () => {
  saveRefreshState();
});
