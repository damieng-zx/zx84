/** How a title's picture is laid out in the frame it is shown in. */

interface Screen {
  readonly width: number;
  readonly height: number;
  readonly pixelAspectX: number;
  readonly activeWidth: number;
  readonly activeHeight: number;
  readonly borderLeft: number;
  readonly borderTop: number;
}

export interface ShotFit { width: number; height: number; left: number; top: number; exact: boolean }

/**
 * Pixel for pixel where the display inside the border fits the frame, and
 * otherwise as large as does. The border takes what room is left over, and the
 * frame cuts the rest of it off. `exact` is true when no pixel is resized.
 */
export function fitShot(screen: Screen, frameWidth: number, frameHeight: number): ShotFit {
  const { pixelAspectX: aspect, activeWidth, activeHeight, borderLeft, borderTop } = screen;
  const scale = Math.min(1, frameWidth / (activeWidth * aspect), frameHeight / activeHeight);
  return {
    width: screen.width * aspect * scale,
    height: screen.height * scale,
    left: Math.round(frameWidth / 2 - (borderLeft + activeWidth / 2) * aspect * scale),
    top: Math.round(frameHeight / 2 - (borderTop + activeHeight / 2) * scale),
    exact: scale === 1 && aspect === 1,
  };
}

/** Which of the machine's screens a picture of this size is of. */
export const screenOfSize = <S extends Screen>(screens: readonly S[], width: number, height: number): S | undefined =>
  screens.find(screen => screen.width === width && screen.height === height);
