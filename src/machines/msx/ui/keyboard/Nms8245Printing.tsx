/**
 * What is printed on the Philips NMS 8245's case, in white and in the orange of
 * the New Media Systems range. The Philips and MSX marks are the makers' own
 * outlines from Wikimedia Commons, where both are in the public domain.
 */

const SANS = 'Helvetica, Arial, sans-serif';

export function PhilipsName() {
  return (
    <svg viewBox="0 0 800 159.842" role="img" aria-label="PHILIPS" fill="currentColor">
      <path d="M558.091 36.654V2.786C602.22 2.121 604.006 1.536 618.596 1.912 641.021 2.478 654.545 8.884 664.27 18.731 673.644 28.222 681.078 42.696 680.733 63.704 680.53 75.8 673.059 120.298 618.96 123.075 612.616 123.641 598.051 123.142 588.8 123.358L597.946 88.61C619.379 90.396 636.384 83.633 637.289 63.346 638.28 40.571 618.092 33.34 597.952 36.906Z" />
      <path d="M597.927 156.111H558.091V29.436H597.927Z" />
      <path d="M741.115 56.787L773.812 68.433C795.578 77.025 800.203 94.46 799.994 109.476 799.514 144.304 771.724 157.361 749.571 159.246 724.382 161.384 704.883 157.165 698.329 156.1V118.198C718.266 124.253 741.466 124.012 749.3 120.958 755.226 118.648 759.728 115.119 759.37 110.487 759.173 107.974 758.921 104.778 751.431 101.576L721.278 90.638C701.915 83.666 694.444 65.282 695.251 48.906 696.89 15.82 723.323-.926 749.714.042 757.856.337 768.825.146 784.777 2.352V39.902C766.904 35.745 758.522 35.813 749.301 36.959 738.986 38.233 734.354 43.567 734.57 49.265 734.674 52.153 737.557 55.319 741.117 56.736Z" />
      <path d="M181.926 59.922H224.823V2.928H264.653V156.136H224.823V94.628H181.926V156.136H142.036V2.928H181.92Z" />
      <path d="M302.178 2.928H342.044V156.136H302.178ZM480.311 2.928H520.184V156.136H480.311ZM419.437 121.351H460.542V156.124H379.558V2.928H419.437Z" />
      <path d="M0 36.654V2.786C44.134 2.121 45.915 1.536 60.511 1.912 82.929 2.478 96.454 8.884 106.185 18.731 115.552 28.222 122.993 42.696 122.648 63.704 122.438 75.8 114.967 120.298 60.868 123.075 54.531 123.641 40.42 123.142 31.17 123.358L39.878 88.61C61.317 90.396 78.31 83.633 79.196 63.346 80.187 40.571 59.993 33.34 39.86 36.906Z" />
      <path d="M39.897 156.111H0V32.065H39.86Z" />
    </svg>
  );
}

/** The shield, simplified to what still shows at a sixteenth of its size: the
 *  outline, the name, the waves in their circle and the two stars. */
function PhilipsShield() {
  return (
    <g fill="none" stroke="#e4e6e4" stroke-width="22">
      <path d="M12 12H583V496C583 658 455 786 297.500 786S12 658 12 496Z" />
      <circle cx="297.5" cy="496" r="252" />
      <path d="M48 470C110 435 150 448 190 470S260 500 297 470 370 435 420 470 500 500 547 470M48 530C110 495 150 508 190 530S260 560 297 530 370 495 420 530 500 560 547 530" />
      <path d="M205 270V440M120 355H290M390 555V725M305 640H475" stroke-width="30" />
      <text
        x="297" y="172" fill="#e4e6e4" stroke="none" text-anchor="middle" font-family={SANS}
        font-size="118" font-weight="800" textLength="500" lengthAdjust="spacingAndGlyphs"
      >PHILIPS</text>
    </g>
  );
}

/** The block at the top right: name, standard, and what is inside. */
export function ModelPlate() {
  const specs = ['64 K ROM', '256 K RAM', '720 K DISK DRIVE', 'DOUBLE SIDED'];
  const widths = [28.5, 32.3, 50.5, 43];
  return (
    <svg viewBox="0 0 85 45.5" role="img" aria-label="Philips NMS 8245, MSX2, 64 K ROM, 256 K RAM, 720 K disk drive, double sided">
      <g fill="#e4e6e4" font-family={SANS} font-style="italic">
        <text x="0" y="7.7" font-size="10" textLength="20.5" lengthAdjust="spacingAndGlyphs">NMS</text>
        <text x="22.5" y="7.7" font-size="10" font-weight="800" textLength="24.5" lengthAdjust="spacingAndGlyphs">8245</text>
        <rect x=".3" y="9" width="24" height="9.7" />
        <text x="24.9" y="18.7" font-size="9" font-weight="700" font-style="normal">2</text>
        {specs.map((text, i) => (
          <text x=".6" y={25 + i * 6.6} font-size="6.9" textLength={widths[i]} lengthAdjust="spacingAndGlyphs">{text}</text>
        ))}
      </g>
      <path
        transform="translate(1.300 10.700) scale(.0435 .0400)" fill="#2d2f2f"
        d="M33.588 153.086L72.478 0H108.541L127.279 66.819 146.725 0H180.666L212.486 112.784 290.121 112.637C298.271 112.558 298.771 95.705 289.518 95.709L244.306 95.106C224.890 95.294 204.418 74.290 205.415 46.316 205.622 20.657 227.996.451 256.619.458L371.938.354 401.283 40.306 429.921 0 477.651.354 425.325 73.893 481.893 153.632 434.414 153.485 401.490 107.731 370.171 153.485 321.734 153.442 376.888 74.600 352.847 39.598 252.602 39.744C241.661 39.845 242.063 57.056 252.688 56.733L294.925 57.379C312.776 57.495 337.916 76.045 337.290 105.005 337.563 138.674 307.239 154.055 292.639 153.235L182.080 153.382 163.695 84.500 145.310 153.235H110.412L91.217 84.853 74.350 153.339Z"
      />
      <g transform="translate(68.800 1.700) scale(.0262 .0255)"><PhilipsShield /></g>
    </svg>
  );
}

/** "New Media Systems" under its piece of a jigsaw. */
export function NewMediaSystems() {
  return (
    <svg viewBox="0 0 75 27" role="img" aria-label="New Media Systems" fill="#e79a6c">
      <path d="M59 16.800L59.300 11.200C56.400 12.200 52.900 11 52.900 8S56.400 4 59.300 5.300L58.500.700C60 .100 62.200.100 63.300.500 62 2.700 62.800 6 65.900 6S69.700 2.700 68.400.500C70.500 0 72.500.300 74.400 1.200V16.800Z" />
      <text
        x="0" y="23.8" font-family="'Bodoni MT Condensed', 'Bodoni 72', 'Times New Roman', Times, serif"
        font-size="10.5" font-weight="700" textLength="75" lengthAdjust="spacingAndGlyphs"
      >New Media Systems</text>
    </svg>
  );
}
