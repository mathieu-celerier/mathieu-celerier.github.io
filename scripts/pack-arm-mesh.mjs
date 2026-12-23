// Rebuilds src/assets/robot/gen3.mesh from Kinova's published meshes (kortex_description, BSD 3-Clause):
//   npm i --no-save meshoptimizer && node scripts/pack-arm-mesh.mjs <kortex_description>/arms/gen3/7dof/meshes
// The site only reads the packed file; run this only to change its level of detail.
//
// Format, gzipped: uint32 header length, JSON header, then per part the 16-bit quantized positions
// followed by the 16-bit triangle indices (white shell first, then dark trim).
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

const { MeshoptSimplifier } = await import('meshoptimizer')
await MeshoptSimplifier.ready

const source = process.argv[2]
// The largest piece of each part is the shell, except on the last one, where it is the camera.
const PARTS = [
  ['base_link', 0],
  ['shoulder_link', 0],
  ['half_arm_1_link', 0],
  ['half_arm_2_link', 0],
  ['forearm_link', 0],
  ['spherical_wrist_1_link', 0],
  ['spherical_wrist_2_link', 0],
  ['bracelet_with_vision_link', 2]
]

const header = []
const buffers = []
for (const [name, shellRank] of PARTS) {
  const file = fs.readFileSync(path.join(source, `${name}.STL`))
  let geometry = new STLLoader().parse(
    file.buffer.slice(file.byteOffset, file.byteOffset + file.length)
  )
  geometry.deleteAttribute('normal')
  geometry = mergeVertices(geometry, 1e-5)
  const positions = geometry.attributes.position.array
  const index = new Uint32Array(geometry.index.array)

  // Connected pieces, by union-find over the triangles.
  const parent = [...Array(positions.length / 3).keys()]
  const find = (a) => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]]
    return a
  }
  for (let i = 0; i < index.length; i += 3) {
    parent[find(index[i])] = find(index[i + 1])
    parent[find(index[i + 1])] = find(index[i + 2])
  }
  const sizes = new Map()
  parent.forEach((_, i) => sizes.set(find(i), (sizes.get(find(i)) ?? 0) + 1))
  const shell = [...sizes].sort((a, b) => b[1] - a[1])[shellRank][0]

  const target = Math.floor((index.length * 0.3) / 3) * 3
  const [kept] = MeshoptSimplifier.simplify(index, positions, 3, target, 0.0025)
  const groups = [[], []]
  for (let i = 0; i < kept.length; i += 3)
    groups[find(kept[i]) === shell ? 0 : 1].push(kept[i], kept[i + 1], kept[i + 2])

  const remap = new Map()
  const vertices = []
  const triangles = groups.flat().map((i) => {
    if (!remap.has(i)) {
      remap.set(i, remap.size)
      vertices.push(positions[3 * i], positions[3 * i + 1], positions[3 * i + 2])
    }
    return remap.get(i)
  })
  const axis = (k) => vertices.filter((_, i) => i % 3 === k)
  const min = [0, 1, 2].map((k) => Math.min(...axis(k)))
  const max = [0, 1, 2].map((k) => Math.max(...axis(k)))
  const quantized = Uint16Array.from(vertices, (v, i) =>
    Math.round(((v - min[i % 3]) / (max[i % 3] - min[i % 3])) * 65535)
  )
  header.push({ vertices: remap.size, shell: groups[0].length, trim: groups[1].length, min, max })
  buffers.push(Buffer.from(quantized.buffer), Buffer.from(Uint16Array.from(triangles).buffer))
}

const json = Buffer.from(JSON.stringify(header))
const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)])
const length = Buffer.alloc(4)
length.writeUInt32LE(padded.length)
const out = zlib.gzipSync(Buffer.concat([length, padded, ...buffers]), { level: 9 })
fs.writeFileSync(new URL('../src/assets/robot/gen3.mesh', import.meta.url), out)
console.log(
  `${header.reduce((n, p) => n + (p.shell + p.trim) / 3, 0)} triangles, ${out.length} bytes`
)
