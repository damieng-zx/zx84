/** "ZX Spectrum" and its number, as moulded into the +2 and +3 cases: `figure`
 *  is what follows the small raised plus, and the largest thing there. */
export function PlusModelName(props: { figure: string }) {
  return (
    <span class="plus-model">
      ZX Spectrum
      <svg viewBox="0 0 9 9" aria-hidden="true"><path d="M3 0H6V3H9V6H6V9H3V6H0V3H3Z" /></svg>
      <b>{props.figure}</b>
    </span>
  );
}
