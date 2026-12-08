import { Component, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Canvas, useFrame, useLoader, type ThreeEvent } from '@react-three/fiber'
import type { Material, Mesh, MeshStandardMaterial, Object3D } from 'three'
import { Html, OrbitControls, PerspectiveCamera, useGLTF } from '@react-three/drei'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { OrbitControls as OrbitHandle } from 'three-stdlib'
import { Box, LocateFixed, MousePointer2 } from 'lucide-react'
import type { Row } from './api'
import { Button } from './components/ui/button'
import { seats, benches, assetForSeat, occupant, closestSeat, type Seat, type Equipment } from './workstations'

type Point = [number, number, number]
const positions: Point[] = [[-3, 0, -2], [0, 0, -2], [3, 0, -2], [-3, 0, 1], [0, 0, 1], [3, 0, 1]]
const modelColors = { monitor: '#374763', laptop: '#687d9b', chair: '#6476a5', desk: '#947962' }

function Block({ at, size, color }: { at: Point; size: Point; color: string }) {
  return <mesh position={at} castShadow receiveShadow><boxGeometry args={size} /><meshStandardMaterial color={color} roughness={0.76} /></mesh>
}
function Desk({ color = modelColors.desk }: { color?: string }) {
  return <>
    <Block at={[0, .86, 0]} size={[2.04, .13, 1.06]} color={color} />
    {[-.88, .88].flatMap(x => [-.42, .42].map(z => <Block key={x + ':' + z} at={[x, .42, z]} size={[.09, .84, .09]} color="#3a465f" />))}
  </>
}
function Chair({ color = modelColors.chair }: { color?: string }) {
  return <>
    <Block at={[0, .48, 0]} size={[.6, .15, .54]} color={color} />
    <Block at={[0, .81, .24]} size={[.56, .55, .12]} color={color} />
    <Block at={[0, .25, 0]} size={[.09, .42, .09]} color="#44536e" />
    <Block at={[0, .08, 0]} size={[.65, .08, .11]} color="#44536e" />
    <Block at={[0, .08, 0]} size={[.11, .08, .65]} color="#44536e" />
  </>
}
function Computer({ laptop, color }: { laptop?: boolean; color: string }) {
  const y = laptop ? .24 : .47
  return <>
    <Block at={[0, y, 0]} size={[laptop ? .64 : .88, laptop ? .4 : .5, .07]} color={color} />
    <Block at={[0, y + .005, .039]} size={[laptop ? .55 : .79, laptop ? .31 : .4, .009]} color="#76b7db" />
    {laptop ? <Block at={[0, .035, .2]} size={[.64, .055, .45]} color={color} /> : <>
      <Block at={[0, .16, -.03]} size={[.08, .25, .08]} color={color} />
      <Block at={[0, .025, .01]} size={[.34, .05, .23]} color={color} />
      <Block at={[0, .025, .35]} size={[.58, .045, .18]} color="#8494aa" />
    </>}
  </>
}
function Model({ kind, selected = false }: { kind: string; selected?: boolean }) {
  const color = selected ? '#7dd3fc' : modelColors[kind as keyof typeof modelColors] || modelColors.monitor
  if (kind === 'chair') return <Chair color={color} />
  if (kind === 'desk') return <Desk color={color} />
  if (kind === 'locker') return <><Block at={[0,.37,0]} size={[.42,.72,.48]} color="#343b44" />{[.15,.37,.59].map(y => <group key={y}><Block at={[0,y,.25]} size={[.39,.20,.035]} color="#505963" /><Block at={[0,y+.035,.28]} size={[.13,.025,.025]} color="#b0b4b8" /></group>)}</>
  return <Computer laptop={kind === 'laptop'} color={color} />
}

// Only the office environment uses this GLB. ItemPreview continues to use the
// original monitor.glb and original Model component.
const officeUrl = '/models/office-equipped.glb?revision=equipped-v2'
const officeRevision = 'Venus assignment v6 · live allocation names'
const officeSlots: Point[] = [
  [-0.592353, 0, -0.149765], [0.257059, 0, -0.149765], [1.106471, 0, -0.149765],
  [-0.592353, 0, 1.889941], [0.257059, 0, 1.889941], [1.106471, 0, 1.889941],
]
const chairAt: Point = [0, 0, 0.463824]
const computerAt: Point = [0, 0.425265, -0.072647]

type OfficeModels = { desk: Object3D; chair: Object3D; monitor: Object3D; laptop: Object3D; display: Object3D }
type OfficeProps = { assets: Row[]; selected?: string; select: (asset: Row) => void }

function OfficePart({ source, selected = false }: { source: Object3D; selected?: boolean }) {
  // Clone the object tree per workstation, while sharing geometry and unselected materials.
  // Selected materials are private so highlighting never affects other stations.
  const { object, privateMaterials } = useMemo(() => {
    const object = source.clone(true)
    const privateMaterials: Material[] = []
    object.traverse(child => {
      const mesh = child as Mesh
      if (!mesh.isMesh) return
      mesh.castShadow = true
      mesh.receiveShadow = true
      if (!selected) return
      const highlight = (material: Material) => {
        const standard = material as MeshStandardMaterial
        if (!standard.isMeshStandardMaterial || material.name.startsWith('Screen')) return material
        const copy = standard.clone()
        copy.map = null
        copy.color.set('#7dd3fc')
        copy.emissive.set('#1b5270')
        copy.emissiveIntensity = 0.30
        privateMaterials.push(copy)
        return copy
      }
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(highlight) : highlight(mesh.material)
    })
    return { object, privateMaterials }
  }, [source, selected])
  useEffect(() => () => { privateMaterials.forEach(material => material.dispose()) }, [privateMaterials])
  return <primitive object={object} />
}

// Generic seated avatars represent allocations, not live physical presence or likenesses.
// VENUS_AVATAR_STYLE: editable presentation preference, not an employee demographic field.
const feminineAvatarNames = new Set<string>(["lavanya","hari priya","bhavani","abinaya","santhiya"])
function SeatedEmployee({ seat, employee }: { seat: Seat; employee: string }) {
  const feminine = feminineAvatarNames.has(employee.trim().toLowerCase())
  const shirt = ['#486d9a', '#567a75', '#8b6479', '#a18256', '#536780'][seat.id % 5]
  const skin = '#b88e70', trousers = '#263449'
  return <group position={seat.chair} rotation={[0, seat.direction === 1 ? 0 : Math.PI, 0]}>
    <mesh position={[0,.455,.01]} castShadow><capsuleGeometry args={[.09,.145,4,12]} /><meshStandardMaterial color={shirt} /></mesh>
    <mesh position={[0,.631,.005]} castShadow><sphereGeometry args={[.071,12,10]} /><meshStandardMaterial color={skin} /></mesh>
    <mesh position={[0,.665,.013]}><sphereGeometry args={[.072,12,8,0,Math.PI*2,0,Math.PI*.59]} /><meshStandardMaterial color="#333037" /></mesh>
    {feminine && <group>
      <mesh position={[0,.611,.065]} castShadow><capsuleGeometry args={[.061,.125,4,12]} /><meshStandardMaterial color="#302a2c" /></mesh>
      {[-1,1].map(side => <mesh key={side} position={[side*.062,.608,.018]} rotation={[0,0,side*.12]}><capsuleGeometry args={[.023,.105,4,8]} /><meshStandardMaterial color="#302a2c" /></mesh>)}
      <mesh position={[0,.535,.10]}><sphereGeometry args={[.040,10,8]} /><meshStandardMaterial color="#302a2c" /></mesh>
    </group>}
    {[-1,1].map(side => <group key={side}>
      <mesh position={[side*.057,.302,-.083]} rotation={[Math.PI/2,0,0]} castShadow><capsuleGeometry args={[.043,.13,4,8]} /><meshStandardMaterial color={trousers} /></mesh>
      <mesh position={[side*.057,.17,-.19]} castShadow><capsuleGeometry args={[.034,.16,4,8]} /><meshStandardMaterial color={trousers} /></mesh>
      <mesh position={[side*.057,.059,-.222]}><boxGeometry args={[.074,.054,.125]} /><meshStandardMaterial color="#25262a" /></mesh>
      <mesh position={[side*.102,.465,-.022]} rotation={[.26,0,side*.20]}><capsuleGeometry args={[.028,.10,4,8]} /><meshStandardMaterial color={shirt} /></mesh>
      <mesh position={[side*.105,.421,-.122]} rotation={[Math.PI/2,0,0]}><capsuleGeometry args={[.022,.135,4,8]} /><meshStandardMaterial color={skin} /></mesh>
    </group>)}
  </group>
}
type Hover = { seat: Seat; kind: Equipment; asset?: Row; benchOnly?: boolean }
const kindLabels: Record<Equipment, string> = { chair: 'Chair', monitor: 'Monitor', keyboard: 'Keyboard / mouse', locker: 'Locker', desk: 'Shared desk', laptop: 'Laptop' }
function WorkstationTooltip({ hover, assets }: { hover: Hover; assets: Row[] }) {
  const { seat, kind, asset, benchOnly } = hover
  const name = occupant(assets, seat)
  const liveAsset = asset ? assets.find(a => a.id === asset.id) : assetForSeat(assets, seat, kind)
  const direct = typeof liveAsset?.assignedTo === 'string' ? liveAsset.assignedTo : undefined
  const names = [...new Set(seats.filter(s => s.bench === seat.bench).map(s => occupant(assets, s)).filter(Boolean))]
  return <Html position={benchOnly ? [benches[seat.bench-1][0], .93, benches[seat.bench-1][2]] : [seat.chair[0], .91, seat.chair[2]]} center style={{ pointerEvents: 'none' }} zIndexRange={[100,60]}>
    <div role="tooltip" style={{pointerEvents:'none',background:'#142033',color:'#fff',padding:'9px 12px',borderRadius:8,boxShadow:'0 3px 14px #0004',minWidth:180,maxWidth:270,fontSize:12,lineHeight:1.45}}>
      <strong>{kindLabels[kind]} · {benchOnly ? `Desk ${seat.bench}` : `Seat ${String(seat.id).padStart(2,'0')}`}</strong>
      {liveAsset && <div style={{opacity:.8}}>{liveAsset.tag}</div>}
      {liveAsset ? <div>{direct ? `Assigned to: ${direct}` : 'Not assigned'}</div> : <div>{kind === 'keyboard' ? 'Workstation accessory (no individual asset record)' : 'No matching asset record'}</div>}
      {benchOnly ? <div>{names.length ? 'Workstation users: '+names.join(', ') : 'No assigned seats'}</div> : kind !== 'chair' && name && name !== direct && <div>Chair occupant: {name}{direct ? '' : ' (workstation association)'}</div>}
      {kind === 'chair' && (['laptop','locker'] as const).map(k => { const linked = assetForSeat(assets, seat, k); return linked ? <div key={k}>{kindLabels[k]}: {linked.tag} · {linked.assignedTo || 'Not assigned'}</div> : null })}
    </div>
  </Html>
}

function VideoOffice({ assets, selected, select, onReady, showSeatNumbers }: OfficeProps & { onReady: () => void; showSeatNumbers: boolean }) {
  const [hover, setHover] = useState<Hover | null>(null)
  useEffect(() => { setHover(null) }, [assets])
  const { scene } = useLoader(GLTFLoader, officeUrl)
  const { environment, models, cutaway } = useMemo(() => {
    const requireNode = (root: Object3D, name: string) => {
      const node = root.getObjectByName(name)
      if (!node) throw new Error(`Office GLB is missing ${name}`)
      return node
    }
    // The file also contains InventoryDefaults for external viewers and a tiny
    // ModelLibrary. Neither is rendered here: live inventory models replace defaults.
    const environment = requireNode(scene, 'OfficeEnvironment').clone(true)
    const library = requireNode(scene, 'ModelLibrary')
    const models: OfficeModels = {
      desk: requireNode(library, 'Desk'), chair: requireNode(library, 'Chair'),
      monitor: requireNode(library, 'Monitor'), laptop: requireNode(library, 'Laptop'),
      display: requireNode(library, 'MonitorDisplay'),
    }
    environment.traverse(child => {
      const mesh = child as Mesh
      if (!mesh.isMesh) return
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      mesh.castShadow = !materials.some(material => material.transparent)
      mesh.receiveShadow = true
    })
    const cutaway = {
      front: requireNode(environment, 'Wall_Front'), back: requireNode(environment, 'Wall_Back'),
      left: requireNode(environment, 'Wall_Left'), right: requireNode(environment, 'Wall_Right'),
      roof: requireNode(environment, 'Roof'), fixtures: requireNode(environment, 'CeilingFixtures'),
    }
    // The initial camera is above and to the front/right of the floor.
    cutaway.front.visible = false
    cutaway.right.visible = false
    cutaway.roof.visible = false
    cutaway.fixtures.visible = false
    return { environment, models, cutaway }
  }, [scene])

  useEffect(() => {
    console.info('[Office 3D] Loaded office-equipped.glb (64 chairs, monitors and lockers)')
    onReady()
  }, [scene, onReady])

  // Cut away only obstructing architecture. Camera position, zoom range, orbit
  // controls and reset are unchanged. Lower the orbit to view the overhead services.
  useFrame(({ camera }) => {
    const { x, y, z } = camera.position
    cutaway.front.visible = z <= 3.77
    cutaway.back.visible = z >= -3.77
    cutaway.left.visible = x >= -5.70
    cutaway.right.visible = x <= 5.70
    cutaway.roof.visible = y < 1.72
    cutaway.fixtures.visible = y < 3.2
  })

  // The GLB merges identical furniture into meshes. Resolve a hit to the closest
  // measured chair, monitor, keyboard or locker center, rather than using one
  // event handler for every desk. All lookups are scoped to the current zone.
  function environmentHit(e: ThreeEvent<PointerEvent> | ThreeEvent<MouseEvent>): Hover | null {
    const name = e.object.name
    if (name.startsWith('WorkstationMonitors_')) {
      const kind = name.endsWith('Keyboards') ? 'keyboard' : 'monitor'
      const seat = closestSeat(e.point, kind === 'keyboard' ? 'keyboard' : 'screen')
      return { seat, kind, asset: assetForSeat(assets, seat, kind) }
    }
    if (name.startsWith('Locker')) {
      const seat = closestSeat(e.point, 'locker')
      return { seat, kind: 'locker', asset: assetForSeat(assets, seat, 'locker') }
    }
    if (/^FixedFurniture_mesh_[567]$/.test(name)) {
      const seat = closestSeat(e.point, 'chair')
      return { seat, kind: 'chair', asset: assetForSeat(assets, seat, 'chair') }
    }
    if (/^FixedFurniture_mesh_[0-4]$/.test(name)) {
      const seat = seats.reduce((best, s) => {
        const dist = (a: Seat) => (benches[a.bench-1][0]-e.point.x)**2 + (benches[a.bench-1][2]-e.point.z)**2
        return dist(s) < dist(best) ? s : best
      })
      return { seat, kind: 'desk', asset: assetForSeat(assets, seat, 'desk'), benchOnly: true }
    }
    return null
  }
  function clearHover() { setHover(null); document.body.style.cursor = '' }
  function updateHover(e: ThreeEvent<PointerEvent>, hit: Hover) {
    e.stopPropagation()
    if (!assets.length) { clearHover(); return }
    document.body.style.cursor = hit.asset ? 'pointer' : ''
    setHover(old => old?.seat.id === hit.seat.id && old.kind === hit.kind && old.asset?.id === hit.asset?.id ? old : hit)
  }
  function clickHit(e: ThreeEvent<MouseEvent>, hit: Hover) {
    if (hit.asset) { e.stopPropagation(); select(hit.asset) }
  }
  return <>
    <group onPointerMove={e => { const hit = environmentHit(e); if (hit) updateHover(e, hit); else clearHover() }}
      onPointerOut={clearHover} onClick={e => { const hit = environmentHit(e); if (hit) clickHit(e, hit) }}>
      <primitive object={environment} />
    </group>
    {officeSlots.map(([x, , z], n) => {
      const seat = seats.find(s => s.legacySlot === n + 1)!
      // Keep legacy slot-bound equipment selectable. Imported chair and monitor
      // tags address the actual seat, independently of the six original slots.
      const legacy = assets.find(a => Number(a.sceneSlot) === n+1 && !/^OFFICE-(CHR|MON|DSK|LTP|LKR)-[0-9]{3}$/.test(String(a.tag)))
      const deskAsset = legacy?.model === 'desk' ? legacy : assetForSeat(assets, seat, 'desk')
      const chairAsset = assetForSeat(assets, seat, 'chair')
      const monitorAsset = assetForSeat(assets, seat, 'monitor')
      const laptopAsset = legacy?.model === 'laptop' ? legacy : undefined
      const seatAt: Point = [n % 3 === 1 ? -0.283137 : 0, chairAt[1], chairAt[2]]
      const screenAt: Point = [seatAt[0], computerAt[1], computerAt[2]]
      const laptopAt: Point = [seatAt[0], computerAt[1], .075]
      const selectable = (at: Point, source: Object3D, kind: Equipment, asset?: Row) => <group position={at}
        onPointerMove={e => {
          const actualKind = kind === 'monitor' && (e.object.name === 'Monitor_mesh_2' || (e.object as Mesh).isMesh && (Array.isArray((e.object as Mesh).material) ? (e.object as Mesh).material as Material[] : [(e.object as Mesh).material as Material]).some(m => m.name.startsWith('Keycaps'))) ? 'keyboard' : kind
          updateHover(e, { seat, kind: actualKind, asset: actualKind === 'keyboard' ? undefined : asset, benchOnly: kind === 'desk' })
        }} onPointerOut={clearHover} onClick={e => clickHit(e, { seat, kind, asset })}>
        <OfficePart source={source} selected={!!asset && asset.id === selected} />
      </group>
      return <group key={n} position={[x, 0, z]}>
        {selectable([0,0,0], models.desk, 'desk', deskAsset)}
        {selectable(seatAt, models.chair, 'chair', chairAsset)}
        {selectable(screenAt, laptopAsset ? models.display : models.monitor, 'monitor', monitorAsset)}
        {laptopAsset && selectable(laptopAt, models.laptop, 'laptop', laptopAsset)}
      </group>
    })}
    {seats.map(seat => {
      const laptop = assetForSeat(assets, seat, 'laptop')
      if (!laptop || !/^OFFICE-LTP-[0-9]{3}$/i.test(String(laptop.tag).trim())) return null
      // Beside the keyboard, facing the same direction as its chair.
      const at: Point = [seat.screen[0] + .17 * seat.direction, computerAt[1], seat.keyboard[2] - .025 * seat.direction]
      return <group key={'laptop-'+seat.id} position={at} rotation={[0,seat.direction === 1 ? 0 : Math.PI,0]}
        onPointerMove={e => updateHover(e, { seat, kind: 'laptop', asset: laptop })}
        onPointerOut={clearHover} onClick={e => clickHit(e, { seat, kind: 'laptop', asset: laptop })}>
        <OfficePart source={models.laptop} selected={laptop.id === selected} />
      </group>
    })}
    {seats.map(seat => occupant(assets, seat) && <group key={seat.id}
      onPointerMove={e => updateHover(e, { seat, kind: 'chair', asset: assetForSeat(assets, seat, 'chair') })}
      onPointerOut={clearHover} onClick={e => clickHit(e, { seat, kind: 'chair', asset: assetForSeat(assets, seat, 'chair') })}>
      <SeatedEmployee seat={seat} employee={occupant(assets, seat) ?? ''} />
    </group>)}
    {showSeatNumbers && seats.map(seat => {
      const name = occupant(assets, seat)
      return <Html key={'occupant-'+seat.id} position={[seat.chair[0], name ? .84 : .53, seat.chair[2]]} center style={{pointerEvents:'none'}} zIndexRange={[20,0]}>
        <div style={{pointerEvents:'none',whiteSpace:'nowrap',fontSize:10,fontWeight:600,color:'#fff',background:name ? '#176849' : '#24354b',borderRadius:4,padding:'2px 4px'}}>{String(seat.id).padStart(2,'0')}{name ? ' · '+name : ''}</div>
      </Html>
    })}
    {hover && <WorkstationTooltip hover={hover} assets={assets} />}
  </>
}

class SceneBoundary extends Component<{ children: ReactNode; fallback: ReactNode; onError?: (error: Error) => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error) { console.error('[3D scene] Rendering failed:', error); this.props.onError?.(error) }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

function StaticFloor({ assets, select, unavailable }: { assets: Row[]; select: (row: Row) => void; unavailable: () => void }) {
  useEffect(() => { unavailable() }, [unavailable])
  return <div className="floor-fallback" aria-label="Static office floor plan">
    {positions.map((_, index) => {
      const asset = assets.find(row => Number(row.sceneSlot) === index + 1)
      return asset ? <button key={index} onClick={() => select(asset)}>{asset.tag}</button> : <div key={index}>Desk {index + 1}</div>
    })}
  </div>
}

export function OfficeScene({ assets, selected, select, label = 'Office floor', zoneControl }: { assets: Row[]; selected?: string; select: (asset: Row) => void; label?: string; zoneControl?: ReactNode }) {
  const controls = useRef<OrbitHandle>(null)
  const [listed, setListed] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [officeStatus, setOfficeStatus] = useState('Loading equipped office…')
  const onReady = useCallback(() => setOfficeStatus(officeRevision + ' · 64 seats'), [])
  const onError = useCallback((error: Error) => setOfficeStatus('Office model error: ' + error.message), [])
  const markUnavailable = useCallback(() => setUnavailable(true), [])
  const assignedRows = assets.filter(a => typeof a.assignedTo === 'string' && a.assignedTo.trim())
  const matchedIds = new Set(seats.flatMap(seat => (['chair','monitor','laptop','locker','desk'] as const).map(k => assetForSeat(assets, seat, k)?.id)))
  const unmapped = assignedRows.filter(a => !matchedIds.has(a.id))
  const fallback = <StaticFloor assets={assets} select={select} unavailable={markUnavailable} />
  return <section className="scene-panel">
    <div className="scene-header"><div><span className="tag"><span className="live-dot" /> SPATIAL VIEW</span><h2>{label}</h2></div>
      <div className="scene-actions">{zoneControl}<Button className="icon-button" variant="secondary" aria-label="Reset camera" disabled={listed || unavailable} onClick={() => controls.current?.reset()}><LocateFixed size={17} /></Button>
        <Button variant="secondary" onClick={() => setListed(value => !value)}>{listed ? unavailable ? 'Floor plan' : '3D view' : 'Equipment list'}</Button></div></div>
    {listed ? <div className="scene-list">{assets.length ? assets.map(asset =>
      <button key={asset.id} onClick={() => select(asset)} aria-pressed={asset.id === selected}><Box size={17} /><span>{asset.item}</span><small>{asset.tag}{asset.assignedTo ? ' · '+asset.assignedTo : ''}</small></button>) :
      <p>No equipment is placed in this zone.</p>}</div> :
      <SceneBoundary fallback={fallback} onError={onError}>
        <Canvas dpr={[1, 1.5]} frameloop="demand" fallback={fallback} shadows aria-label="Interactive office floor">
          <PerspectiveCamera makeDefault position={[11, 10, 14]} fov={36} />
          <OrbitControls ref={controls} makeDefault target={[0, .2, 0]} minDistance={9} maxDistance={28} maxPolarAngle={Math.PI / 2.12} />
          <ambientLight intensity={1.75} /><directionalLight position={[3, 10, 5]} intensity={2.5} castShadow shadow-mapSize={[1024, 1024]} shadow-camera-left={-8} shadow-camera-right={8} shadow-camera-bottom={-7} shadow-camera-top={7} />
          <Suspense fallback={null}>
            <VideoOffice assets={assets} selected={selected} select={select} onReady={onReady} showSeatNumbers={false} />
          </Suspense>
        </Canvas>
      </SceneBoundary>}
    <div className="scene-foot"><span><MousePointer2 size={14} />{listed || unavailable ? 'Select an asset to inspect' : 'Drag to orbit · Scroll to zoom'}</span><span>{assets.length} linked assets · {seats.filter(seat => occupant(assets, seat)).length}/64 assigned seats</span></div>
    {(label !== 'Office floor' || assets.length > 0) && <div className="scene-foot" style={{flexWrap:'wrap',overflowWrap:'anywhere'}}>
      <span>API: {assets.length} assets · {assignedRows.length} assigned · {unmapped.length} assigned but unmapped</span>
      {unmapped.length > 0 && <span>Unmapped: {unmapped.slice(0,8).map(a => a.tag).join(', ')}{unmapped.length > 8 ? '…' : ''}</span>}
      {!assets.length && <span>No asset records received for this zone. Check the selected zone and restart the API.</span>}
    </div>}
    {!listed && <div role="status" className="scene-foot" style={{ overflowWrap: 'anywhere' }}><span>{unavailable && !officeStatus.startsWith('Office model error:') ? '3D unavailable – equipment list is still available' : officeStatus}</span></div>}
  </section>
}

function MonitorModel() {
  const { scene } = useGLTF('/models/monitor.glb')
  return <primitive object={scene} />
}

export function ItemPreview({ kind }: { kind: string }) {
  const fallback = <div className="preview-fallback"><Box size={34} /><span>{kind} preview</span></div>
  return <div className="item-preview"><SceneBoundary key={kind} fallback={fallback}>
    <Canvas camera={{ position: [2, 1.6, 2.6], fov: 34 }} frameloop="demand" dpr={[1, 1.5]} fallback={fallback}>
      <ambientLight intensity={2} /><directionalLight position={[2, 3, 4]} intensity={2.7} />
      <Suspense fallback={<group position={[0, -.2, 0]}><Model kind={kind} /></group>}>
        <group position={[0, -.25, 0]}>{kind === 'monitor' ? <MonitorModel /> : <Model kind={kind} />}</group>
      </Suspense>
      <OrbitControls enablePan={false} />
    </Canvas>
  </SceneBoundary></div>
}
