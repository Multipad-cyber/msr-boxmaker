import { useLoader } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import objUrl from "./assets/banana/banana.obj?url";
import textureUrl from "./assets/banana/banana.jpg?url";

// The model is in metres and lies flat in its XY plane, about 18 cm long.
const METRES = 1000;
/** Half its thickness, in mm: lifting it by this sets it on the ground. */
const HALF_THICK = 15.5;
/** How far its curve reaches either side of its length, in mm, once turned. */
const BANANA_HALF_WIDTH = 41;
const HALF_LENGTH = 90;
/** Ground each banana of the pile claims, in mm², with room to spare. */
const AREA_EACH = 24000;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

const noRaycast = () => {};

/** A small seeded random, so banana n lies where it lay before more came. */
function random(seed: number) {
  let s = (seed * 2654435761) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A banana for scale, lying beside the box with its length along the depth,
 * and, on request, a pile of more round the box. Bananas are props: they
 * can't be picked, so clicks and drops pass to the box.
 */
export default function Banana({ x, groundZ, reach, more }: {
  /** Where the first banana's near side lies. */
  x: number;
  groundZ: number;
  /** How far the box reaches from its centre: the pile starts clear of it. */
  reach: number;
  /** How many more bananas lie round the box. */
  more: number;
}) {
  const obj = useLoader(OBJLoader, objUrl);
  const map = useLoader(THREE.TextureLoader, textureUrl);
  const { banana, geometry, material } = useMemo(() => {
    map.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshStandardMaterial({ map, roughness: 0.55 });
    const banana = obj.clone();
    let geometry: THREE.BufferGeometry | null = null;
    banana.traverse((o) => {
      o.raycast = noRaycast;
      if (o instanceof THREE.Mesh) {
        o.material = material;
        geometry ??= o.geometry;
      }
    });
    return { banana, geometry: geometry as THREE.BufferGeometry | null, material };
  }, [obj, map]);

  const pile = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = pile.current;
    if (!mesh) return;
    mesh.raycast = noRaycast;
    // A sunflower spiral round the box: each banana gets its own patch of
    // ground, and the next ones go further out without moving the first.
    const r0 = reach + HALF_LENGTH + 40;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const scale = new THREE.Vector3(METRES, METRES, METRES);
    for (let i = 0; i < more; i++) {
      const rnd = random(i + 1);
      const r = Math.sqrt(r0 * r0 + (i + 0.5) * AREA_EACH / Math.PI);
      const a = i * GOLDEN_ANGLE + (rnd() - 0.5) * 0.3;
      // Any way round, and some lying on their other side.
      e.set(rnd() < 0.5 ? 0 : Math.PI, 0, rnd() * Math.PI * 2, "ZXY");
      q.setFromEuler(e);
      m.compose(new THREE.Vector3(r * Math.cos(a), r * Math.sin(a), groundZ + HALF_THICK), q, scale);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [more, reach, groundZ, geometry]);

  return (
    <>
      <primitive
        object={banana}
        position={[x + BANANA_HALF_WIDTH, 0, groundZ + HALF_THICK]}
        rotation={[0, 0, Math.PI / 2]}
        scale={METRES}
      />
      {/* One draw call for the whole pile; keyed on its size, as an instanced mesh can't grow. */}
      {more > 0 && geometry && <instancedMesh key={more} ref={pile} args={[geometry, material, more]} />}
    </>
  );
}
