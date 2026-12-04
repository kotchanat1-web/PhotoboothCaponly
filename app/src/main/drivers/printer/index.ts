import type { PrintSize } from '../../../shared/studio'
import { copyFile, mkdir } from 'node:fs/promises'
import { basename, join } from 'node:path'

// Printer abstraction (PRN-9). Real printers: windows.ts (DEC-028).

export interface PrinterStatus {
  ready: boolean
  model?: string
  error?: string
}

export interface PrintOptions {
  /** 2x6 = the file is one strip; one copy is one sheet of 4x6 with two of them (PRN-3) */
  size: PrintSize
  /** what the job is waiting for right now, e.g. new paper; null = going on */
  onProblem?: (problem: string | null) => void
  /** give up and take the job out of the printer's queue; absent = wait for staff */
  timeoutMs?: number
  signal?: AbortSignal
}

export interface PrinterDriver {
  readonly id: string
  status(): Promise<PrinterStatus>
  print(filePath: string, copies: number, options: PrintOptions): Promise<void>
}

/** Mock printer: "prints" by copying the file into `outDir` once per copy. */
export class MockPrinter implements PrinterDriver {
  readonly id = 'mock'
  constructor(private outDir: string, private opts: { forceNotReady?: boolean } = {}) {}

  async status(): Promise<PrinterStatus> {
    if (this.opts.forceNotReady) return { ready: false, error: 'mock printer forced not ready' }
    return { ready: true, model: 'Mock printer' }
  }

  async print(filePath: string, copies: number): Promise<void> {
    await mkdir(this.outDir, { recursive: true })
    for (let i = 1; i <= copies; i++) {
      await copyFile(filePath, join(this.outDir, `${Date.now()}-${i}-${basename(filePath)}`))
    }
  }
}
