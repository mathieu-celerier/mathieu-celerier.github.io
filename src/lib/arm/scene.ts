// Draws the arm with three.js. Everything physical happens elsewhere: the scene receives link frames
// in the arm's own coordinates (z up, metres) and converts at the boundary.
import {
  ACESFilmicToneMapping,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Path,
  PCFShadowMap,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  Scene,
  ShadowMaterial,
  Shape,
  Vector2,
  Vector3,
  WebGLRenderer
} from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

import type { Frame } from './dynamics'
import type { Vec3 } from './gen3-model'

/** Where the camera stands, and where on screen (fractions of the canvas) its target lands. */
export interface View {
  target: Vec3
  yaw: number
  pitch: number
  distance: number
  screen: [number, number]
}

export const PEG = { radius: 0.02, length: 0.15 }
export const FIXTURE = { x: 0.5, y: 0, top: 0.14, hole: 0.027, size: 0.17 }
export const DOOR = {
  hinge: [0.46, 0.36] as [number, number],
  radius: 0.36,
  height: 0.62,
  centre: 0.45
}

const toScene = (p: Vec3) => new Vector3(p[0], p[2], -p[1])
const toArm = (v: Vector3): Vec3 => [v.x, -v.z, v.y]

interface Part {
  vertices: number
  shell: number
  trim: number
  min: Vec3
  max: Vec3
}

async function loadParts(url: string): Promise<BufferGeometry[]> {
  const response = await fetch(url)
  if (!response.ok || !response.body) throw new Error(`Robot model: ${response.status}`)
  const data = await new Response(
    response.body.pipeThrough(new DecompressionStream('gzip'))
  ).arrayBuffer()
  const length = new DataView(data).getUint32(0, true)
  const parts: Part[] = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, length)))
  let offset = 4 + length
  return parts.map((part) => {
    // Typed views need 2-byte alignment; the header is padded to 4 and everything after is 16-bit.
    const quantized = new Uint16Array(data, offset, part.vertices * 3)
    offset += quantized.byteLength
    const index = new Uint16Array(data, offset, part.shell + part.trim)
    offset += index.byteLength
    const geometry = new BufferGeometry()
    geometry.setAttribute(
      'position',
      new BufferAttribute(
        Float32Array.from(
          quantized,
          (v, i) => part.min[i % 3] + (v / 65535) * (part.max[i % 3] - part.min[i % 3])
        ),
        3
      )
    )
    geometry.setIndex(new BufferAttribute(index, 1))
    const smooth = toCreasedNormals(geometry, 0.7)
    smooth.addGroup(0, part.shell, 0)
    smooth.addGroup(part.shell, part.trim, 1)
    return smooth
  })
}

export class ArmScene {
  readonly renderer: WebGLRenderer
  readonly camera = new PerspectiveCamera(30, 1, 0.1, 20)
  private scene = new Scene()
  private links: Mesh[] = []
  private key = new DirectionalLight(0xffffff, 3)
  private hemisphere = new HemisphereLight(0xffffff, 0x3355dd, 1.1)
  private peg = new Group()
  private fixture: Mesh
  private door = new Group()
  private raycaster = new Raycaster()
  private size = { width: 1, height: 1 }

  static async create(canvas: HTMLCanvasElement, modelUrl: string) {
    return new ArmScene(canvas, await loadParts(modelUrl))
  }

  private constructor(canvas: HTMLCanvasElement, parts: BufferGeometry[]) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true })
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.12
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = PCFShadowMap

    const pmrem = new PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    this.scene.environmentIntensity = 0.45
    pmrem.dispose()

    const shell = new MeshStandardMaterial({ color: 0xf7f8fb, roughness: 0.38 })
    const trim = new MeshStandardMaterial({ color: 0x161c30, roughness: 0.42 })
    for (const geometry of parts) {
      const mesh = new Mesh(geometry, [shell, trim])
      mesh.castShadow = mesh.receiveShadow = true
      mesh.matrixAutoUpdate = false
      this.links.push(mesh)
      this.scene.add(mesh)
    }
    this.links[0].matrix.makeRotationX(-Math.PI / 2)

    const { key } = this
    key.target.position.set(0.3, 0.3, 0)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    key.shadow.radius = 5
    key.shadow.bias = -0.0004
    key.shadow.normalBias = 0.004
    Object.assign(key.shadow.camera, {
      left: -1.4,
      right: 1.4,
      top: 1.4,
      bottom: -1.4,
      near: 0.5,
      far: 6
    })
    this.scene.add(key, key.target, this.hemisphere)

    const floor = new Mesh(new PlaneGeometry(12, 12), new ShadowMaterial({ opacity: 0.26 }))
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    this.scene.add(floor)

    // The part being inserted, held by the tool, and the block it goes into.
    const metal = new MeshStandardMaterial({ color: 0x161c30, roughness: 0.3, metalness: 0.2 })
    const pin = new Mesh(new CylinderGeometry(PEG.radius, PEG.radius, PEG.length, 40), shell)
    pin.position.y = PEG.length / 2
    const holder = new Mesh(new CylinderGeometry(0.034, 0.034, 0.03, 40), metal)
    holder.position.y = 0.015
    this.peg.add(pin, holder)
    const half = FIXTURE.size / 2
    const outline = new Shape()
      .moveTo(-half, -half)
      .lineTo(half, -half)
      .lineTo(half, half)
      .lineTo(-half, half)
      .closePath()
    outline.holes.push(new Path().absarc(0, 0, FIXTURE.hole, 0, Math.PI * 2))
    this.fixture = new Mesh(
      new ExtrudeGeometry(outline, { depth: FIXTURE.top, bevelEnabled: false, curveSegments: 40 }),
      metal
    )
    this.fixture.rotation.x = -Math.PI / 2
    this.fixture.position.copy(toScene([FIXTURE.x, FIXTURE.y, 0]))

    // The door that is not there: a translucent panel, its hinge and its handle.
    const glass = new MeshStandardMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.34,
      roughness: 0.2
    })
    const width = DOOR.radius + 0.07
    const panel = new Mesh(new BoxGeometry(width, DOOR.height, 0.018), glass)
    panel.position.x = width / 2
    const post = new Mesh(new CylinderGeometry(0.014, 0.014, DOOR.height + 0.06, 24), metal)
    const handle = new Mesh(new CylinderGeometry(0.02, 0.02, 0.05, 24), metal)
    handle.rotation.x = Math.PI / 2
    handle.position.set(DOOR.radius, 0, 0)
    this.door.add(panel, post, handle)
    this.door.position.copy(toScene([DOOR.hinge[0], DOOR.hinge[1], DOOR.centre]))

    for (const group of [this.peg, this.door])
      group.traverse((o) => {
        if (o instanceof Mesh) o.castShadow = o.receiveShadow = o.material !== glass
      })
    this.fixture.castShadow = this.fixture.receiveShadow = true
    this.scene.add(this.peg, this.fixture, this.door)
  }

  resize(width: number, height: number) {
    this.size = { width, height }
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75))
    this.renderer.setSize(width, height, false)
  }

  /** `frames` as returned by the forward kinematics: seven links, then the tool. */
  pose(frames: Frame[]) {
    const base = new Matrix4().makeRotationX(-Math.PI / 2)
    const place = (f: Frame, out: Matrix4) =>
      out
        .set(
          f.R[0],
          f.R[1],
          f.R[2],
          f.p[0],
          f.R[3],
          f.R[4],
          f.R[5],
          f.p[1],
          f.R[6],
          f.R[7],
          f.R[8],
          f.p[2],
          0,
          0,
          0,
          1
        )
        .premultiply(base)
    for (let i = 0; i < 7; i++) place(frames[i], this.links[i + 1].matrix)
    const tool = place(frames[7], new Matrix4()).multiply(new Matrix4().makeRotationX(Math.PI / 2))
    tool.decompose(this.peg.position, this.peg.quaternion, new Vector3())
  }

  /** Each prop grows in and out between 0 and 1. */
  props({ peg = 0, door = 0, angle = 0 }) {
    this.peg.visible = this.fixture.visible = peg > 0.01
    this.peg.scale.setScalar(Math.max(peg, 0.01))
    this.fixture.scale.set(1, 1, Math.max(peg, 0.01))
    this.door.visible = door > 0.01
    this.door.scale.set(1, Math.max(door, 0.01), 1)
    this.door.rotation.y = angle
  }

  look(view: View, bounce: string) {
    const { width, height } = this.size
    const target = toScene(view.target)
    const flat = Math.cos(view.pitch) * view.distance
    this.camera.position
      .set(
        Math.sin(view.yaw) * flat,
        Math.sin(view.pitch) * view.distance,
        Math.cos(view.yaw) * flat
      )
      .add(target)
    this.camera.aspect = width / height
    this.camera.setViewOffset(
      width,
      height,
      (0.5 - view.screen[0]) * width,
      (0.5 - view.screen[1]) * height,
      width,
      height
    )
    this.camera.lookAt(target)
    this.camera.updateMatrixWorld()
    // The light stays over the viewer's left shoulder, so the arm is never seen from its dark side.
    this.key.position.set(Math.sin(view.yaw - 0.75) * 2, 2.7, Math.cos(view.yaw - 0.75) * 2)
    this.hemisphere.groundColor.set(new Color(bounce))
  }

  render() {
    this.renderer.render(this.scene, this.camera)
  }

  /** Arm coordinates to canvas pixels. */
  project(p: Vec3): [number, number] {
    const v = toScene(p).project(this.camera)
    return [((v.x + 1) / 2) * this.size.width, ((1 - v.y) / 2) * this.size.height]
  }

  private aim(x: number, y: number) {
    this.raycaster.setFromCamera(
      new Vector2((x / this.size.width) * 2 - 1, 1 - (y / this.size.height) * 2),
      this.camera
    )
  }

  /** The moving link under the pointer, if any. */
  pick(x: number, y: number): { link: number; point: Vec3 } | null {
    this.aim(x, y)
    const movable = this.peg.visible ? [...this.links.slice(1), this.peg] : this.links.slice(1)
    const hit = this.raycaster.intersectObjects(movable, true)[0]
    if (!hit) return null
    const link = this.links.indexOf(hit.object as Mesh)
    return { link: link < 0 ? 6 : link - 1, point: toArm(hit.point) }
  }

  /** Where the pointer lands on the plane facing the camera through `through`. */
  onPlane(x: number, y: number, through: Vec3): Vec3 {
    this.aim(x, y)
    const plane = new Plane().setFromNormalAndCoplanarPoint(
      this.camera.getWorldDirection(new Vector3()),
      toScene(through)
    )
    const out = this.raycaster.ray.intersectPlane(plane, new Vector3())
    return out ? toArm(out) : through
  }

  dispose() {
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return
      o.geometry.dispose()
      for (const m of [o.material].flat()) m.dispose()
    })
    this.scene.environment?.dispose()
    this.renderer.dispose()
  }
}
