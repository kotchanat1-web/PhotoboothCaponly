// CAM-9: camera abstraction. Real Canon/Nikon/Fuji drivers come in M1-3 and implement this same interface.

export interface CameraStatus {
  ready: boolean
  model?: string
  error?: string
  /** frame size after mounting rotation (webcam drivers) */
  width?: number
  height?: number
  /** labels of all video inputs seen (webcam drivers) — logged to help pick camera.webcam.deviceLabel */
  devices?: string[]
  /** current exposure read back from the camera (digicam driver, CAM-1) */
  exposure?: Record<string, string>
}

export interface CameraDriver {
  readonly id: string
  /** Where the UI gets live view from: generated, getUserMedia, or frames proxied from digiCamControl. */
  readonly liveViewSource: 'mock' | 'webcam' | 'digicam'
  detect(): Promise<CameraStatus>
  /** CAM-4: take the photo and write it as JPEG to `destPath`. */
  capture(destPath: string): Promise<void>
  /** Last resort after a failed shot: reset whatever sits between us and the camera, then report (DEC-026). */
  recover?(): Promise<CameraStatus>
  /** DEC-041: the shot comes in about 2 s — focus now (on the face) so the shutter does not focus on the background */
  prepare?(): Promise<void>
  /** DEC-039: current exposure and the values the camera offers (DSLR drivers) */
  settings?(): Promise<{ values: Record<string, { value: string; values: string[]; enabled?: boolean }>; mode?: string }>
  /** DEC-039: set one exposure value on the camera; throws with the reason */
  setSetting?(key: string, value: string): Promise<void>
}

/** Supplies one JPEG frame (from the live view shown in the UI). */
export type FrameSource = () => Promise<Buffer>
export type ProbeSource = () => Promise<CameraStatus>
