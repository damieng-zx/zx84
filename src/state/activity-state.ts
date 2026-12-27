/**
 * Activity State - LED indicators for I/O activity.
 *
 * Tracks per-frame I/O activity for status bar LEDs:
 * - Input devices (keyboard, joystick, mouse)
 * - Tape/disk operations
 * - Audio (beeper, AY)
 * - Screen effects (rainbow)
 * - Transcription mode
 */

import { createSignal } from 'solid-js';
import type { OcrGridName } from '@/ocr/ocr.ts';

// Input devices
const _ledKbd = createSignal(false);
export const ledKbd = _ledKbd[0];
export const setLedKbd = _ledKbd[1];

const _ledKemp = createSignal(false);
export const ledKemp = _ledKemp[0];
export const setLedKemp = _ledKemp[1];

const _ledMouse = createSignal(false);
export const ledMouse = _ledMouse[0];
export const setLedMouse = _ledMouse[1];

// Tape/disk
const _ledEar = createSignal(false);
export const ledEar = _ledEar[0];
export const setLedEar = _ledEar[1];

const _ledLoad = createSignal(false);
export const ledLoad = _ledLoad[0];
export const setLedLoad = _ledLoad[1];

const _ledTapeTurbo = createSignal(false);
export const ledTapeTurbo = _ledTapeTurbo[0];
export const setLedTapeTurbo = _ledTapeTurbo[1];

const _ledDsk = createSignal(false);
export const ledDsk = _ledDsk[0];
export const setLedDsk = _ledDsk[1];

// Audio
const _ledBeep = createSignal(false);
export const ledBeep = _ledBeep[0];
export const setLedBeep = _ledBeep[1];

const _ledAy = createSignal(false);
export const ledAy = _ledAy[0];
export const setLedAy = _ledAy[1];

// Whether the machine's sound can be shown as notes
const _notesAvailable = createSignal(false);
export const notesAvailable = _notesAvailable[0];
export const setNotesAvailable = _notesAvailable[1];

// Screen effects
const _ledRainbow = createSignal(false);
export const ledRainbow = _ledRainbow[0];
export const setLedRainbow = _ledRainbow[1];

// Which chip's display a two-display machine is showing (the 128's 40/80 columns); 0 = n/a
const _displayColumns = createSignal(0);
export const displayColumns = _displayColumns[0];
export const setDisplayColumns = _displayColumns[1];

// Input-recording (.rzx) playback: frames played and the recording's length; total 0 = none
const _replayFrame = createSignal(0);
export const replayFrame = _replayFrame[0];
export const setReplayFrame = _replayFrame[1];
const _replayTotal = createSignal(0);
export const replayTotal = _replayTotal[0];
export const setReplayTotal = _replayTotal[1];

// Transcription
const _ledText = createSignal(false);
export const ledText = _ledText[0];
export const setLedText = _ledText[1];

const _transcribeMode = createSignal<'off' | 'text'>('off');
export const transcribeMode = _transcribeMode[0];
export const setTranscribeMode = _transcribeMode[1];

const _transcribeText = createSignal('');
export const transcribeText = _transcribeText[0];
export const setTranscribeText = _transcribeText[1];

const _transcribeHtml = createSignal('');
export const transcribeHtml = _transcribeHtml[0];
export const setTranscribeHtml = _transcribeHtml[1];

/** Cell grid currently driving the transcribe overlay. */
const _transcribeGrid = createSignal<OcrGridName>('32x24');
export const transcribeGrid = _transcribeGrid[0];
export const setTranscribeGrid = _transcribeGrid[1];

/** Where that grid sits in the framebuffer, when the machine says it is not
 *  simply the active area (see TranscribeDriver.run). Buffer pixels. */
type TranscribeField = { x: number; y: number; width: number; height: number };
const sameField = (a: TranscribeField | null, b: TranscribeField | null) =>
  a === b || (!!a && !!b
    && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
// The driver hands back a fresh object every frame, so compare by value —
// otherwise the overlay effect would re-render on every frame rather than only
// when the text or its box actually moves.
const _transcribeField = createSignal<TranscribeField | null>(null, { equals: sameField });
export const transcribeField = _transcribeField[0];
export const setTranscribeField = _transcribeField[1];
