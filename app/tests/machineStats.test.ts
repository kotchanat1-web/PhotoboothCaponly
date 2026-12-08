import { describe, expect, it } from 'vitest'
import { tmpdir } from 'node:os'
import { MachineStats } from '../src/main/machineStats'

describe('MachineStats (DEC-047)', () => {
  it('reads CPU, memory and free disk of this computer', async () => {
    const s = new MachineStats(tmpdir())
    const m = await s.read()
    expect(m['cpu']).toBeGreaterThanOrEqual(0)
    expect(m['cpu']).toBeLessThanOrEqual(100)
    expect(m['memTotalMb']).toBeGreaterThan(m['memFreeMb']!)
    expect(m['diskFreeGb']).toBeGreaterThan(0)
  })

  it('a folder that cannot be read is not a disk problem', async () => {
    expect(await new MachineStats('Z:/no/such/folder').diskProblem()).toBeNull()
  })
})
