/**
 * The on/off row of a Peripherals-pane entry: a checkbox and the device's name,
 * greyed out with the reason when its ROM failed to load, and anything passed
 * as children (a freeze button) beside it. Shared by the pane's generic rows and
 * a machine's own controls, so every switch looks and behaves the same.
 */

import type { JSX } from 'solid-js';

export function PeripheralSwitch(props: {
  label: string;
  title: string;
  checked: boolean;
  disabled?: boolean;
  /** Why the device's ROM failed to load: shown as the tooltip and greys it out. */
  failure?: string;
  onChange: (on: boolean) => void;
  children?: JSX.Element;
}) {
  return (
    <div class="multiface-row">
      <label
        class="mf-check"
        classList={{ 'rom-failed': !!props.failure && !!props.disabled }}
        title={props.failure || props.title}
      >
        <input
          type="checkbox"
          checked={props.checked}
          disabled={props.disabled}
          onChange={(e) => props.onChange(e.currentTarget.checked)}
        />
        {props.label}
      </label>
      {props.children}
    </div>
  );
}
