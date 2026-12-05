import * as THREE from 'three';

// Rigid robot rig. Every joint is an Object3D pivot sitting exactly at its
// hinge, with identity rotation in the rest pose, so X = pitch (forward/back),
// Y = twist, Z = sideways roll for every joint. Parts hang off joints.
//
// Robot faces +Z. Its left side is +X (".L"), right side is -X (".R").

// world-space rest positions of every joint
export function jointLayout() {
  const L = {
    pelvis: [0, 0.30, 0],
    spine: [0, 0.27, 0], // waist: leaning bends here, so the torso base stays clear of the boots
    neck: [0, 0.655, 0],
    head: [0, 0.69, 0],
    chest: [0, 0.476, 0.25],
  };
  for (const [side, s] of [['L', 1], ['R', -1]]) {
    L[`shoulder.${side}`] = [0.30 * s, 0.615, 0];
    L[`elbow.${side}`] = [0.378 * s, 0.535, 0.005];
    L[`wrist.${side}`] = [0.468 * s, 0.296, 0.012];
    L[`hip.${side}`] = [0.118 * s, 0.232, 0.05];
    L[`knee.${side}`] = [0.212 * s, 0.288, 0.06];
    L[`ear.${side}`] = [0.545 * s, 1.055, 0];
  }
  return L;
}

const PARENT = {
  pelvis: null,
  spine: 'pelvis',
  neck: 'spine',
  head: 'neck',
  chest: 'spine',
  'shoulder.L': 'spine', 'shoulder.R': 'spine',
  'elbow.L': 'shoulder.L', 'elbow.R': 'shoulder.R',
  'wrist.L': 'elbow.L', 'wrist.R': 'elbow.R',
  'hip.L': 'pelvis', 'hip.R': 'pelvis',
  'knee.L': 'hip.L', 'knee.R': 'hip.R',
  'ear.L': 'head', 'ear.R': 'head',
};

export function createRig() {
  const layout = jointLayout();
  const root = new THREE.Group();
  root.name = 'RoboBuddy';
  const joints = {};
  const world = {};

  const make = (name) => {
    if (joints[name]) return joints[name];
    const j = new THREE.Group();
    j.name = `joint:${name}`;
    j.userData.joint = name;
    const parentName = PARENT[name];
    const parent = parentName ? make(parentName) : root;
    const p = new THREE.Vector3().fromArray(layout[name]);
    world[name] = p.clone();
    if (parentName) p.sub(world[parentName]);
    j.position.copy(p);
    parent.add(j);
    joints[name] = j;
    return j;
  };
  Object.keys(PARENT).forEach(make);

  // add a joint at runtime (fingers etc.) given a world rest position
  const addJoint = (name, parentName, worldPos) => {
    const j = new THREE.Group();
    j.name = `joint:${name}`;
    j.userData.joint = name;
    world[name] = worldPos.clone();
    j.position.copy(worldPos).sub(world[parentName]);
    joints[parentName].add(j);
    joints[name] = j;
    return j;
  };

  // add a joint from a local offset (rest rotations are identity, so this
  // offset is also the world offset)
  const addLocalJoint = (name, parentName, offset) =>
    addJoint(name, parentName, world[parentName].clone().add(offset));

  // move a joint's rest position, keeping its children where they were
  const move = (name, worldPos) => {
    const j = joints[name];
    const parentName = Object.keys(joints).find((k) => joints[k] === j.parent);
    world[name] = worldPos.clone();
    j.position.copy(worldPos);
    if (parentName) j.position.sub(world[parentName]);
    for (const c of j.children) {
      const cn = c.userData.joint;
      if (cn && world[cn]) c.position.copy(world[cn]).sub(worldPos);
    }
  };

  // convert a world-space rest position into a joint's local space
  const local = (jointName, x, y, z) => new THREE.Vector3(x, y, z).sub(world[jointName]);

  return { root, joints, world, addJoint, addLocalJoint, move, local };
}
