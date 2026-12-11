import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'

// DEC-057: MediaPipe Face Landmarker for the photo editor in the main process. The files come from the program
// itself (booth://mediapipe/), so it works offline. Main calls window.findMesh(url) with a picture of one face.

let ready: Promise<FaceLandmarker> | null = null
function landmarker(): Promise<FaceLandmarker> {
  ready ??= (async () => {
    const files = await FilesetResolver.forVisionTasks('booth://mediapipe')
    return FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: 'booth://mediapipe/face_landmarker.task', delegate: 'CPU' },
      runningMode: 'IMAGE',
      numFaces: 3,
      minFaceDetectionConfidence: 0.4
    })
  })()
  ready.catch(() => (ready = null))
  return ready
}

/** the points of the face at its centre (x, y: 0..1 of the picture; z: depth, about the scale of x), null = none. Main cuts each picture around one
 *  face, so in a group photo a neighbour can show up near the edge, sometimes bigger: never take that one. */
async function findMesh(url: string): Promise<[number, number, number][] | null> {
  // not <img>.decode(): it never finishes in a window that is not shown (this one never is)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`picture ${res.status}`)
  const img = await createImageBitmap(await res.blob())
  const r = (await landmarker()).detect(img)
  img.close()
  let best: [number, number, number][] | null = null
  let bestGap = Infinity
  for (const f of r.faceLandmarks) {
    const xs = f.map((p) => p.x)
    const ys = f.map((p) => p.y)
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2
    const cy = (Math.max(...ys) + Math.min(...ys)) / 2
    const gap = Math.hypot(cx - 0.5, cy - 0.5)
    if (gap < bestGap) {
      bestGap = gap
      best = f.map((p) => [p.x, p.y, p.z])
    }
  }
  return best
}

;(window as unknown as { findMesh: typeof findMesh; meshReady: () => Promise<boolean> }).findMesh = findMesh
;(window as unknown as { meshReady: () => Promise<boolean> }).meshReady = () => landmarker().then(() => true)
